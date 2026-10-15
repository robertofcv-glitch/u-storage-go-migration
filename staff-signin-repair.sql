-- APPROVED SCOPE: restore the missing staff-signup policy table only.
-- Run this ENTIRE statement in the PRODUCTION SQL console.
-- No users, roles, passwords, or existing business records are modified.
DO $repair$
DECLARE
  staff_count integer;
  staff_fingerprint text;
  inserted_count integer;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '30s', true);
  -- Serialize repeated executions and keep the approved cohort stable.
  PERFORM pg_advisory_xact_lock(20261015, 18001);
  IF to_regclass('public.existing_staff_signup_exemptions') IS NOT NULL THEN
    RAISE NOTICE 'No changes: staff-policy table already exists. Run the verification query.';
    RETURN;
  END IF;
  IF to_regclass('public.auth_identities') IS NULL
     OR to_regclass('public.initial_admin_claims') IS NULL THEN
    RAISE EXCEPTION 'Unexpected database: authentication tables are missing. Nothing changed.';
  END IF;
  LOCK TABLE public.users, public.user_roles, public.companies,
    public.company_memberships IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*), md5(coalesce(string_agg(u.id, ',' ORDER BY u.id), ''))
    INTO staff_count, staff_fingerprint
  FROM public.users u
  WHERE EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = u.id AND r.is_active = true AND r.role <> 'client'
  ) OR EXISTS (
    SELECT 1 FROM public.company_memberships m
    JOIN public.companies c ON c.id = m.company_id
    WHERE m.user_id = u.id AND m.status = 'active'
      AND c.classification IN ('partner', 'both')
  );
  IF staff_count <> 12 OR staff_fingerprint <> 'dfb5583e4bc93a1b43f63a9ecb9995e0' THEN
    RAISE EXCEPTION 'Staff cohort changed since approval. Nothing changed; request a fresh review.';
  END IF;

  CREATE TABLE public.existing_staff_signup_exemptions (
    user_id varchar PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    recorded_at timestamp NOT NULL DEFAULT now()
  );
  INSERT INTO public.existing_staff_signup_exemptions(user_id)
  SELECT u.id FROM public.users u
  WHERE EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = u.id AND r.is_active = true AND r.role <> 'client'
  ) OR EXISTS (
    SELECT 1 FROM public.company_memberships m
    JOIN public.companies c ON c.id = m.company_id
    WHERE m.user_id = u.id AND m.status = 'active'
      AND c.classification IN ('partner', 'both')
  );
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count <> 12 THEN
    RAISE EXCEPTION 'Snapshot verification failed. Repair rolled back.';
  END IF;
  RAISE NOTICE 'Repair complete: preserved 12 existing staff sign-in exemptions. No roles changed.';
END
$repair$;
