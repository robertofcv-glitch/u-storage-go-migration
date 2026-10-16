import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { getAccountDatabase } from "../db";
import { logEvent } from "../privateLogging";

// The expected digest is checked independently of the owner's approval value.
export const PRE_QUOTE_SCHEMA_DIGEST = "ee4af49f4466b8cca930090cefcf7b802835559607028f981457aff449dd4c56";
let ready = false;
export const preQuoteNotificationSchemaReady = () => ready;

export async function initializePreQuoteNotifications() {
  ready = false;
  try {
    const admin = getAccountDatabase();
    const inspect = async () => {
      const result = await admin.execute(sql`SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name='pre_quote_notifications'`);
      const present = new Set(result.rows.map(row => row.column_name));
      const expected = ["id", "quote_id", "channel", "state", "payload", "support_message_id", "created_at", "expires_at", "updated_at"];
      return { absent: !present.size, complete: expected.every(name => present.has(name)) };
    };
    let schema = await inspect();
    if (!schema.complete && schema.absent &&
        process.env.NODE_ENV === "production" &&
        process.env.CLERK_ACCOUNT_MODE === "existing-platform" &&
        process.env.FRESH_LAUNCH_MODE !== "true" &&
        process.env.PRE_QUOTE_SCHEMA_APPROVAL === PRE_QUOTE_SCHEMA_DIGEST) {
      const statement = await readFile("pre-quote-notifications.sql", "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
        return readFile("dist/pre-quote-notifications.sql", "utf8");
      });
      if (createHash("sha256").update(statement).digest("hex") !== PRE_QUOTE_SCHEMA_DIGEST)
        throw new Error("Pre-quote schema digest mismatch");
      await admin.execute(sql.raw(statement));
      schema = await inspect();
    }
    ready = schema.complete;
    logEvent("quote.notification_schema", { result: ready ? "ready" : "not-ready" });
  } catch (error) {
    logEvent("quote.notification_schema", { result: "failed", error }, "error");
  }
}
