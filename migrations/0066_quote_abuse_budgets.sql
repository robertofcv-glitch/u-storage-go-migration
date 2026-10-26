-- Additive, explicitly applied only. Never installed by runtime startup.
CREATE TABLE IF NOT EXISTS quote_abuse_budgets (
  key varchar(64) PRIMARY KEY,
  state jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quote_abuse_expiry ON quote_abuse_budgets (expires_at);
