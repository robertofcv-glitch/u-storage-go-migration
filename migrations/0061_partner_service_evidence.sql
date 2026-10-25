-- Reviewed rollout only. Never applied automatically to production.
CREATE TABLE IF NOT EXISTS partner_service_evidence (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id varchar NOT NULL REFERENCES operational_services(id) ON DELETE CASCADE,
  assignment_id varchar NOT NULL REFERENCES dispatch_assignments(id),
  company_id varchar NOT NULL REFERENCES mover_profiles(id),
  actor_id varchar NOT NULL REFERENCES users(id),
  request_key text NOT NULL,
  request_digest text NOT NULL,
  revision text NOT NULL,
  file_name text NOT NULL,
  content_base64 text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT partner_service_evidence_size CHECK (length(content_base64) <= 2800000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_partner_service_evidence_request
  ON partner_service_evidence(service_id, assignment_id, actor_id, request_key);
-- ORM exports can create the table first. Verify/install the bound separately.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'partner_service_evidence'::regclass
    AND conname = 'partner_service_evidence_size') THEN
    ALTER TABLE partner_service_evidence ADD CONSTRAINT partner_service_evidence_size
      CHECK (length(content_base64) <= 2800000);
  END IF;
END $$;
