-- Additive delegated-access metadata only. No operational records or providers.
CREATE TABLE IF NOT EXISTS claude_connector_clients (
 id text PRIMARY KEY, metadata jsonb NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS claude_connector_grants (
 id text PRIMARY KEY, user_id text NOT NULL, client_id text NOT NULL,
 application text NOT NULL, role text NOT NULL, categories jsonb NOT NULL,
 resource text NOT NULL, created_at timestamp NOT NULL DEFAULT now(),
 expires_at timestamp NOT NULL, revoked_at timestamp, last_access_at timestamp
);
CREATE INDEX IF NOT EXISTS claude_connector_grants_user ON claude_connector_grants(user_id);
CREATE TABLE IF NOT EXISTS claude_connector_requests (
 hash text PRIMARY KEY, data jsonb NOT NULL, expires_at timestamp NOT NULL, consumed_at timestamp
);
CREATE TABLE IF NOT EXISTS claude_connector_credentials (
 hash text PRIMARY KEY, kind text NOT NULL, grant_id text NOT NULL, data jsonb NOT NULL,
 expires_at timestamp NOT NULL, used_at timestamp
);
CREATE INDEX IF NOT EXISTS claude_connector_credentials_grant ON claude_connector_credentials(grant_id);
CREATE TABLE IF NOT EXISTS claude_connector_access_events (
 id text PRIMARY KEY, user_id text NOT NULL, client_id text NOT NULL, grant_id text NOT NULL,
 role text NOT NULL, event text NOT NULL, tool text, outcome text NOT NULL,
 correlation text NOT NULL, created_at timestamp NOT NULL DEFAULT now()
);
