-- Additive only. Never infer historical claim eligibility from contact email.
CREATE TABLE IF NOT EXISTS guest_quote_submissions (
  quote_id varchar PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  contact_email text NOT NULL,
  submitted_at timestamp NOT NULL DEFAULT now(),
  claimed_at timestamp
);
