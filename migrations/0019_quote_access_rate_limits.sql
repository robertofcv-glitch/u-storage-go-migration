CREATE TABLE IF NOT EXISTS quote_access_rate_limits (
  key varchar(64) PRIMARY KEY,
  window_started_at timestamp NOT NULL,
  last_attempt_at timestamp NOT NULL,
  attempts integer NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quote_access_rate_window ON quote_access_rate_limits(window_started_at);
