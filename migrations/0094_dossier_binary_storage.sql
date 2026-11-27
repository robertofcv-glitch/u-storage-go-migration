BEGIN;
-- Source references remain soft: authorized cleanup may remove a source while
-- retained provenance and the object inventory remain available for review.
CREATE TABLE IF NOT EXISTS dossier_binary_objects (
  quote_id varchar NOT NULL,
  source text NOT NULL,
  source_id varchar NOT NULL,
  target text NOT NULL,
  object_key text NOT NULL,
  byte_size integer NOT NULL CONSTRAINT dossier_binary_size CHECK (byte_size > 0 AND byte_size <= 10485760),
  sha256 text NOT NULL,
  fingerprint text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CONSTRAINT dossier_binary_state CHECK (state IN ('pending','committed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, source_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS dossier_binary_target_key ON dossier_binary_objects(target, object_key);
-- No cleanup trigger, automatic byte migration, or deletion policy is installed.
-- Preserve this inventory explicitly in an already-installed cleanup registry;
-- do not install cleanup or expand who may perform it.
DO $binary_cleanup$
DECLARE definition text; marker text := '(''quotes'',''id'',''id'','''',''delete'')';
BEGIN
  IF to_regprocedure('public.quote_test_cleanup_relations()') IS NOT NULL THEN
    definition := pg_get_functiondef('public.quote_test_cleanup_relations()'::regprocedure);
    IF position('dossier_binary_objects' in definition)=0 THEN
      IF position(marker in definition)=0 THEN
        RAISE EXCEPTION 'Cleanup registry drift requires review';
      END IF;
      definition := replace(definition,marker,
        '(''dossier_binary_objects'',''source_id'',''quote_id'',''quotes'',''retain''),' || marker);
      EXECUTE definition;
    END IF;
  END IF;
END;
$binary_cleanup$;
COMMIT;
