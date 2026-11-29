-- Additive managed schema preparation only. No records, providers, or guards.
-- Runtime tolerates missing optional measurement columns.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS acquisition jsonb;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS campaign_evidence jsonb;
ALTER TABLE marketing_page_views ADD COLUMN IF NOT EXISTS campaign_evidence jsonb;
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS origin varchar(20) NOT NULL DEFAULT 'generated';
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS name varchar(120) NOT NULL DEFAULT '';
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS partner varchar(120) NOT NULL DEFAULT '';
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS placement varchar(120) NOT NULL DEFAULT '';
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS signature text;
ALTER TABLE marketing_campaign_links ADD COLUMN IF NOT EXISTS utm_term varchar(120);
CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_link_signature ON marketing_campaign_links(signature);
CREATE TABLE IF NOT EXISTS campaign_contact_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment varchar(20) NOT NULL,
  event varchar(20) NOT NULL,
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_campaign_contact_created ON campaign_contact_events(created_at);
