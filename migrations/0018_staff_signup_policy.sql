-- Snapshot existing staff exactly once. Never exempt newly promoted clients on
-- a subsequent startup, and never change existing roles or memberships.
DO $$
BEGIN
  IF to_regclass('public.existing_staff_signup_exemptions') IS NULL THEN
    CREATE TABLE public.existing_staff_signup_exemptions (
      user_id varchar PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
      recorded_at timestamp NOT NULL DEFAULT now()
    );
    INSERT INTO public.existing_staff_signup_exemptions(user_id)
    SELECT DISTINCT id FROM public.users u
    WHERE EXISTS (SELECT 1 FROM public.user_roles r
      WHERE r.user_id = u.id AND r.is_active = true AND r.role <> 'client')
    OR EXISTS (SELECT 1 FROM public.company_memberships m
      JOIN public.companies c ON c.id = m.company_id
      WHERE m.user_id = u.id AND m.status = 'active'
      AND c.classification IN ('partner', 'both'));
  END IF;
END $$;
