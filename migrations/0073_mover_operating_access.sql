-- Exception attached to ordinary partner activation, not a separate access state.
-- Never backfill approvals or resources.
ALTER TABLE mover_profiles ADD COLUMN IF NOT EXISTS operating_tools_override boolean NOT NULL DEFAULT false;
