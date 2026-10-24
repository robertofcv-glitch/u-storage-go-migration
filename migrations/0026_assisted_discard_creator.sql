-- Separate narrow, manually approved prerequisite for owned-draft discard.
-- No backfill: missing creator evidence must remain missing, not reassigned.
-- ORM exports may already have created this independent table without its
-- references. Validate existing rows; never delete or repair orphaned history.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='assisted_draft_closures'::regclass AND conname='assisted_draft_closures_quote_id_fkey') THEN
    ALTER TABLE assisted_draft_closures ADD CONSTRAINT assisted_draft_closures_quote_id_fkey
      FOREIGN KEY (quote_id) REFERENCES quotes(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid='assisted_draft_closures'::regclass AND conname='assisted_draft_closures_discarded_by_fkey') THEN
    ALTER TABLE assisted_draft_closures ADD CONSTRAINT assisted_draft_closures_discarded_by_fkey
      FOREIGN KEY (discarded_by) REFERENCES users(id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION guard_assisted_original_creator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.quote_origin = 'assisted' AND (
    NEW.created_by_admin_id IS DISTINCT FROM OLD.created_by_admin_id OR
    NEW.acting_employee_id IS DISTINCT FROM OLD.acting_employee_id OR
    NEW.quote_origin IS DISTINCT FROM OLD.quote_origin
  ) THEN
    RAISE EXCEPTION 'Assisted original creator is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS assisted_original_creator_guard ON quotes;
CREATE TRIGGER assisted_original_creator_guard BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION guard_assisted_original_creator();
