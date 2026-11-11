-- Additive authority contract only. No launch flags, backfill or outbound activation.
CREATE TABLE IF NOT EXISTS manual_sourcing_commands (
 id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
 quote_id varchar NOT NULL, key text NOT NULL, payload_hash text NOT NULL,
 actor_id varchar NOT NULL, kind text NOT NULL, evidence jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS manual_sourcing_command_key ON manual_sourcing_commands(quote_id,key);
CREATE OR REPLACE FUNCTION guard_manual_sourcing_command() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Manual sourcing receipts are append-only';
END $$;
DROP TRIGGER IF EXISTS manual_sourcing_command_guard ON manual_sourcing_commands;
CREATE TRIGGER manual_sourcing_command_guard BEFORE UPDATE OR DELETE ON manual_sourcing_commands
 FOR EACH ROW EXECUTE FUNCTION guard_manual_sourcing_command();
