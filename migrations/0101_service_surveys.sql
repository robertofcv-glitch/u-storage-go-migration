-- Additive survey storage. No service-stage updates, historical invitations,
-- messages, responses, grants or existing feedback-marker conversions.
CREATE TABLE IF NOT EXISTS service_survey_versions (
 id text PRIMARY KEY, definition jsonb NOT NULL, published_by text NOT NULL,
 published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_survey_settings (
 id text PRIMARY KEY CHECK(id='service'), version_id text NOT NULL REFERENCES service_survey_versions(id),
 trigger text NOT NULL DEFAULT 'service_performed' CHECK(trigger IN ('in_progress','service_performed','disabled')),
 activated_at timestamptz NOT NULL DEFAULT now(), updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_survey_questions (
 id text PRIMARY KEY, active boolean NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_survey_options (
 id text PRIMARY KEY, question_id text NOT NULL REFERENCES service_survey_questions(id), active boolean NOT NULL,
 created_by text NOT NULL, updated_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_survey_question_revisions (
 id text PRIMARY KEY, question_id text NOT NULL REFERENCES service_survey_questions(id), revision integer NOT NULL,
 definition jsonb NOT NULL, recorded_by text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT service_survey_question_revision_unique UNIQUE(question_id,revision)
);
CREATE TABLE IF NOT EXISTS service_survey_invitations (
 id text PRIMARY KEY, service_id text NOT NULL UNIQUE REFERENCES operational_services(id),
 version_id text NOT NULL REFERENCES service_survey_versions(id), token_hash text NOT NULL UNIQUE, token_encrypted text NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, answered_at timestamptz, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS service_survey_responses (
 id text PRIMARY KEY, service_id text NOT NULL UNIQUE REFERENCES operational_services(id),
 invitation_id text UNIQUE REFERENCES service_survey_invitations(id), version_id text NOT NULL REFERENCES service_survey_versions(id),
 answers jsonb NOT NULL, overall integer CHECK(overall BETWEEN 1 AND 5), comments text NOT NULL, respondent_name text NOT NULL,
 incomplete boolean NOT NULL, mode text NOT NULL CHECK(mode IN ('digital','historical')),
 collected_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(), recorded_by text, source text, evidence text,
 CHECK(mode <> 'historical' OR (recorded_by IS NOT NULL AND length(source)>0 AND length(evidence)>0))
);
CREATE TABLE IF NOT EXISTS service_survey_deliveries (
 id text PRIMARY KEY, invitation_id text NOT NULL REFERENCES service_survey_invitations(id),
 service_id text NOT NULL REFERENCES operational_services(id), automatic boolean NOT NULL, recipient text,
 message_revision integer NOT NULL DEFAULT 1, state text NOT NULL, safe_error text, requested_by text NOT NULL, release jsonb NOT NULL DEFAULT '{}', provider_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS service_survey_automatic_unique ON service_survey_deliveries(service_id) WHERE automatic=true;
CREATE TABLE IF NOT EXISTS service_survey_events (
 id text PRIMARY KEY, service_id text, actor_id text NOT NULL, type text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
