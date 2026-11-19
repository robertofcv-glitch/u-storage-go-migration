import { eq, getTableColumns, sql } from "drizzle-orm";
import { whatsappConfig, type InsertWhatsappConfig, type WhatsappConfig } from "@shared/schema";
import { db } from "../db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const { provider: _provider, metaAppId: _app, metaWabaId: _waba, metaPhoneId: _phone,
  metaGraphVersion: _version, metaOutboundEnabled: _enabled, ...legacy } = getTableColumns(whatsappConfig);

// Explicitly tolerate an older schema before the separately approved rollout.
// Do not catch DB failures and pretend that Twilio is selected.
const configFields = {
  ...legacy,
  provider: sql<string>`coalesce(to_jsonb(whatsapp_config)->>'provider', 'twilio')`,
  metaAppId: sql<string | null>`to_jsonb(whatsapp_config)->>'meta_app_id'`,
  metaWabaId: sql<string | null>`to_jsonb(whatsapp_config)->>'meta_waba_id'`,
  metaPhoneId: sql<string | null>`to_jsonb(whatsapp_config)->>'meta_phone_id'`,
  metaGraphVersion: sql<string | null>`to_jsonb(whatsapp_config)->>'meta_graph_version'`,
  metaOutboundEnabled: sql<boolean>`coalesce((to_jsonb(whatsapp_config)->>'meta_outbound_enabled')::boolean, false)`,
};

export async function readWhatsappConfig(connection: Tx | typeof db = db): Promise<WhatsappConfig | undefined> {
  const [row] = await connection.select(configFields).from(whatsappConfig).orderBy(whatsappConfig.id).limit(1);
  return row;
}

export async function lockWhatsappConfig(tx: Tx, write: boolean) {
  if (write) await tx.execute(sql`select pg_advisory_xact_lock(984370494233384::bigint)`);
  else await tx.execute(sql`select pg_advisory_xact_lock_shared(984370494233384::bigint)`);
  return readWhatsappConfig(tx);
}

export async function whatsappCloudSchemaReady(connection: Tx | typeof db = db) {
  const result = await connection.execute<{ ready: boolean }>(sql`
    select (
      (select count(*) from pg_attribute where attrelid = 'whatsapp_config'::regclass and not attisdropped
        and attname in ('provider','meta_app_id','meta_waba_id','meta_phone_id','meta_graph_version','meta_outbound_enabled')) = 6
      and (select count(*) from pg_attribute where attrelid = 'whatsapp_messages'::regclass and not attisdropped
        and attname in ('meta_phone_id','meta_message_id','provider_timestamp')) = 3
      and exists (select 1 from pg_index where indexrelid = to_regclass('uq_wa_messages_meta_identity')
        and indrelid = 'whatsapp_messages'::regclass and indisvalid and indisunique)
      and to_regclass('whatsapp_status_receipts') is not null and to_regclass('delivery_operations') is not null
    ) as ready`);
  return result.rows[0]?.ready === true;
}

export async function writeLegacyWhatsappConfig(data: Partial<InsertWhatsappConfig>) {
  const { whatsappNumber, isActive, lastConnectionCheck, connectionStatus, updatedBy } = data;
  return db.transaction(async tx => {
    const existing = await lockWhatsappConfig(tx, true);
    if (existing) {
      const patch = Object.fromEntries(Object.entries({
        whatsappNumber, isActive, lastConnectionCheck, connectionStatus, updatedBy,
      }).filter(([, value]) => value !== undefined));
      await tx.update(whatsappConfig).set({ ...patch, updatedAt: new Date() }).where(eq(whatsappConfig.id, existing.id));
    } else {
      await tx.execute(sql`insert into whatsapp_config (whatsapp_number, is_active, last_connection_check, connection_status, updated_by)
        values (${whatsappNumber ?? null}, ${isActive ?? false}, ${lastConnectionCheck ?? null},
          ${connectionStatus ?? "not_configured"}, ${updatedBy ?? null})`);
    }
    const saved = await readWhatsappConfig(tx);
    if (!saved) throw new Error("WhatsApp settings could not be saved");
    return saved;
  });
}
