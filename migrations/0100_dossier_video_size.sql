-- Only private object mappings grow. JSON, intake and document limits do not.
ALTER TABLE dossier_binary_objects ADD COLUMN IF NOT EXISTS upload_lease_until timestamptz;
ALTER TABLE dossier_binary_objects DROP CONSTRAINT IF EXISTS dossier_binary_size;
ALTER TABLE dossier_binary_objects ADD CONSTRAINT dossier_binary_size
  CHECK (byte_size > 0 AND byte_size <= 52428800);
