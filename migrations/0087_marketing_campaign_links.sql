-- Additive, no backfill. Apply only through reviewed schema rollout.
CREATE TABLE IF NOT EXISTS marketing_campaign_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    landing_path varchar(100) NOT NULL,
    utm_source varchar(120) NOT NULL,
    utm_medium varchar(120) NOT NULL,
    utm_campaign varchar(120) NOT NULL,
    utm_content varchar(120),
    url varchar(8192) NOT NULL,
    note varchar(500) NOT NULL DEFAULT '',
    created_by varchar NOT NULL,
    updated_by varchar NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_marketing_campaign_links_created
    ON marketing_campaign_links (created_at, id);
