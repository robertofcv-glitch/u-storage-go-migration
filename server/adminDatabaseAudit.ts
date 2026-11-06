import { logEvent } from "./privateLogging";

/** Viewing data must remain possible during a genuine database read-only
 * outage. Only that specific write rejection is tolerated; never retry using a writer. */
export async function recordDatabaseView(writeAudit: () => Promise<unknown>): Promise<void> {
  try {
    await writeAudit();
  } catch (error) {
    let cause: any = error;
    for (let depth = 0; cause && depth < 4; depth++, cause = cause.cause) {
      if (cause.code === "25006") {
        logEvent("admin.database_view_audit_unavailable", { error, result: "blocked" }, "warn");
        return;
      }
    }
    throw error;
  }
}
