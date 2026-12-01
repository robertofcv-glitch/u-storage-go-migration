-- Additive contest tables only. Development/isolated preview preparation.
-- Production schema requires owner approval through the supported Publish flow.
CREATE TABLE IF NOT EXISTS contests (
 id text PRIMARY KEY, name text NOT NULL, settings jsonb NOT NULL, version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS contest_participants (
 id text PRIMARY KEY, contest_id text NOT NULL REFERENCES contests(id),
 user_id text, email text NOT NULL, name text NOT NULL, team_key text NOT NULL, team_name text NOT NULL,
 kind text NOT NULL, match_status text NOT NULL, multiple_confirmed_by text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
DROP INDEX IF EXISTS contest_participant_email;
CREATE UNIQUE INDEX IF NOT EXISTS contest_participant_team_email ON contest_participants(contest_id,email,team_key);
CREATE TABLE IF NOT EXISTS contest_lead_overrides (
 id text PRIMARY KEY, contest_id text NOT NULL REFERENCES contests(id), lead_id text NOT NULL,
 excluded integer NOT NULL, reason text NOT NULL, actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS contest_snapshots (
 id text PRIMARY KEY, label text NOT NULL, cut_at timestamptz NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(),
 actor_id text NOT NULL, data jsonb NOT NULL, is_final boolean NOT NULL DEFAULT false, deleted_at timestamptz
);
-- These two columns belong solely to the new, not-yet-released contest table.
ALTER TABLE contest_snapshots ADD COLUMN IF NOT EXISTS is_final boolean NOT NULL DEFAULT false;
ALTER TABLE contest_snapshots ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE TABLE IF NOT EXISTS contest_email_log (
 id text PRIMARY KEY, snapshot_id text NOT NULL REFERENCES contest_snapshots(id), contest_id text NOT NULL REFERENCES contests(id),
 recipient text NOT NULL, cc jsonb NOT NULL, subject text NOT NULL, body_text text NOT NULL, status text NOT NULL,
 actor_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 preview_id text NOT NULL, payload jsonb NOT NULL
);
ALTER TABLE contest_email_log ADD COLUMN IF NOT EXISTS preview_id text NOT NULL DEFAULT 'unprepared';
ALTER TABLE contest_email_log ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}';
