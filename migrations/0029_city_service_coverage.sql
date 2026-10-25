-- Reviewed additive handoff ONLY. No startup or production execution.
-- Configuration starts in preparation mode; no geometry is inferred or seeded.
CREATE TABLE IF NOT EXISTS city_service_coverage (
  id text PRIMARY KEY CHECK (id = 'platform'),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  enabled boolean NOT NULL DEFAULT false,
  allow_intercity boolean NOT NULL DEFAULT false,
  areas jsonb NOT NULL DEFAULT '{}'::jsonb,
  audit jsonb NOT NULL DEFAULT '[]'::jsonb
);
INSERT INTO city_service_coverage(id) VALUES ('platform') ON CONFLICT DO NOTHING;
