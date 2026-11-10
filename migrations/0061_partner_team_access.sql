-- Additive, reviewed prerequisite. Never run automatically over restored/live
-- data: conflicting legacy individual mappings require explicit owner review.
BEGIN;
ALTER TABLE partner_company_memberships ADD COLUMN IF NOT EXISTS personnel_id varchar;
ALTER TABLE partner_company_memberships ADD COLUMN IF NOT EXISTS invitation_expires_at timestamp;
ALTER TABLE partner_crews ADD COLUMN IF NOT EXISTS account_binding_id varchar;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_partner_membership_personnel') THEN
    ALTER TABLE partner_company_memberships ADD CONSTRAINT fk_partner_membership_personnel
      FOREIGN KEY (personnel_id) REFERENCES partner_crews(id) ON DELETE RESTRICT;
  END IF;
END $$;
-- Deliberately fail instead of choosing a winning account/personnel record.
CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_individual_account
  ON partner_crews(mover_profile_id, member_user_id)
  WHERE member_user_id IS NOT NULL AND identity_kind = 'individual';
CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_pending_personnel
  ON partner_company_memberships(company_id, personnel_id)
  WHERE personnel_id IS NOT NULL AND status = 'invited';

CREATE OR REPLACE FUNCTION guard_partner_personnel_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.account_binding_id IS NOT NULL AND NEW.account_binding_id IS DISTINCT FROM OLD.account_binding_id THEN
      RAISE EXCEPTION 'Personnel account binding history is immutable';
    END IF;
  END IF;
  -- Preserve approved account deletion without making the retired personnel
  -- identity claimable by another account. Bookings/history remain untouched.
  IF TG_OP = 'UPDATE' AND OLD.member_user_id IS NOT NULL AND NEW.member_user_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.member_user_id) THEN
    NEW.account_binding_id := coalesce(OLD.account_binding_id, OLD.member_user_id);
    NEW.is_active := false;
    RETURN NEW;
  END IF;
  IF NEW.member_user_id IS NOT NULL AND NEW.account_binding_id IS NOT NULL AND NEW.account_binding_id IS DISTINCT FROM NEW.member_user_id THEN
    RAISE EXCEPTION 'Retired personnel identity cannot be claimed by a new account';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.identity_kind = 'individual' AND OLD.member_user_id IS NOT NULL OR OLD.account_binding_id IS NOT NULL) AND
     (NEW.member_user_id IS DISTINCT FROM OLD.member_user_id OR
      NEW.mover_profile_id IS DISTINCT FROM OLD.mover_profile_id OR
      NEW.identity_kind IS DISTINCT FROM OLD.identity_kind) THEN
    RAISE EXCEPTION 'Bound personnel identity cannot be transferred or reclassified';
  END IF;
  IF NEW.member_user_id IS NOT NULL AND NEW.identity_kind <> 'individual' THEN
    RAISE EXCEPTION 'Shared/legacy crews cannot be linked to individual accounts';
  END IF;
  IF NEW.account_binding_id IS NOT NULL AND NEW.member_user_id IS NOT NULL AND
    NOT EXISTS (SELECT 1 FROM auth_identities WHERE user_id = NEW.member_user_id) THEN
    RAISE EXCEPTION 'Secure personnel binding requires a verified platform identity';
  END IF;
  IF NEW.member_user_id IS NOT NULL AND
     (TG_OP = 'INSERT' OR NEW.member_user_id IS DISTINCT FROM OLD.member_user_id) AND NOT EXISTS (
    SELECT 1 FROM partner_company_memberships m
    WHERE m.company_id = NEW.mover_profile_id AND
      (m.user_id = NEW.member_user_id AND m.status = 'active' OR
       m.personnel_id = NEW.id AND m.status = 'invited' AND
       lower(m.invited_email) = (SELECT lower(email) FROM users WHERE id = NEW.member_user_id)))
  THEN RAISE EXCEPTION 'Personnel link requires an intended company membership'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_personnel_identity ON partner_crews;
CREATE TRIGGER trg_partner_personnel_identity BEFORE INSERT OR UPDATE ON partner_crews
  FOR EACH ROW EXECUTE FUNCTION guard_partner_personnel_identity();

CREATE OR REPLACE FUNCTION guard_partner_membership_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p partner_crews%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.user_id IS NOT NULL AND
    (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.company_id IS DISTINCT FROM OLD.company_id)
  THEN RAISE EXCEPTION 'Accepted membership identity cannot be transferred'; END IF;
  IF NEW.personnel_id IS NOT NULL THEN
    SELECT * INTO p FROM partner_crews WHERE id = NEW.personnel_id FOR UPDATE;
    IF NOT FOUND OR p.mover_profile_id <> NEW.company_id OR p.identity_kind <> 'individual' THEN
      RAISE EXCEPTION 'Membership personnel must be an individual in this company';
    END IF;
    IF NEW.status = 'active' AND (NEW.user_id IS NULL OR p.member_user_id IS DISTINCT FROM NEW.user_id) THEN
      RAISE EXCEPTION 'Active membership personnel must match its verified account link';
    END IF;
    IF NEW.status = 'active' AND NEW.role = 'operative' AND p.account_binding_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Operational access requires explicit verified personnel binding';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_partner_membership_identity ON partner_company_memberships;
CREATE TRIGGER trg_partner_membership_identity BEFORE INSERT OR UPDATE ON partner_company_memberships
  FOR EACH ROW EXECUTE FUNCTION guard_partner_membership_identity();
COMMIT;
