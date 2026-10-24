-- Additive only. No vehicle receives inferred availability or invented identity.
ALTER TABLE partner_vehicles ADD COLUMN IF NOT EXISTS make text;
ALTER TABLE partner_vehicles ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE partner_vehicles ADD COLUMN IF NOT EXISTS availability_pattern jsonb;
ALTER TABLE partner_vehicles ADD COLUMN IF NOT EXISTS availability_revision integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS vehicle_schedule_events (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id varchar NOT NULL REFERENCES partner_vehicles(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  kind text NOT NULL,
  evidence jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vehicle_schedule_events_vehicle ON vehicle_schedule_events(vehicle_id, revision);
