BEGIN;
CREATE TABLE IF NOT EXISTS dossier_entries (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id varchar NOT NULL,
  source text NOT NULL,
  source_id varchar NOT NULL,
  request_key text,
  fingerprint text,
  provenance jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dossier_source_unique ON dossier_entries(source, source_id);
CREATE UNIQUE INDEX IF NOT EXISTS dossier_request_unique ON dossier_entries(quote_id, request_key);
CREATE INDEX IF NOT EXISTS dossier_quote_created ON dossier_entries(quote_id, created_at);
CREATE TABLE IF NOT EXISTS service_evidence_files (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id varchar NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size integer NOT NULL,
  file_data text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_evidence_quote ON service_evidence_files(quote_id);
-- Metadata is retained like quote history. Bytes follow the existing authorized
-- quote-cleanup boundary. Neither table grants permission to delete a quote.
CREATE OR REPLACE FUNCTION immutable_dossier_provenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Dossier provenance is append-only';
END;
$$;
DROP TRIGGER IF EXISTS dossier_provenance_immutable ON dossier_entries;
CREATE TRIGGER dossier_provenance_immutable BEFORE UPDATE OR DELETE ON dossier_entries
FOR EACH ROW EXECUTE FUNCTION immutable_dossier_provenance();
-- Extend only the already-installed cleanup registry, not its permissions,
-- guards, confirmation protocol or activation. Never install cleanup here.
DO $dossier_cleanup$
DECLARE definition text; marker text := '(''quotes'',''id'',''id'','''',''delete'')';
BEGIN
  IF to_regprocedure('public.quote_test_cleanup_relations()') IS NOT NULL THEN
    definition := pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure);
    IF position('dossier_entries' in definition)=0 THEN
      IF position(marker in definition)=0 THEN
        RAISE EXCEPTION 'Cleanup registry drift requires review';
      END IF;
      definition := replace(definition,marker,
        '(''dossier_entries'',''id'',''quote_id'',''quotes'',''retain''),' ||
        '(''service_evidence_files'',''id'',''quote_id'',''quotes'',''delete''),' || marker);
      EXECUTE definition;
    END IF;
  END IF;
END;
$dossier_cleanup$;
COMMIT;
