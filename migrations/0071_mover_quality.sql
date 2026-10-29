-- Additive review-only rollout. Never apply to the source/production at startup,
-- backfill performance, release outbound messaging or activate supply.
CREATE TABLE IF NOT EXISTS mover_incident_events (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id varchar NOT NULL, incident_id varchar NOT NULL,
 version integer NOT NULL CHECK(version > 0), actor_id varchar NOT NULL,
 action text NOT NULL, reason text NOT NULL, snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mover_incident_revision ON mover_incident_events(incident_id, version);
CREATE INDEX IF NOT EXISTS mover_incident_company ON mover_incident_events(company_id, created_at);
CREATE OR REPLACE FUNCTION retain_mover_incident_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Mover incident history is append-only'; END;
$$;
DROP TRIGGER IF EXISTS mover_incident_retain ON mover_incident_events;
CREATE TRIGGER mover_incident_retain BEFORE UPDATE OR DELETE ON mover_incident_events
FOR EACH ROW EXECUTE FUNCTION retain_mover_incident_history();
