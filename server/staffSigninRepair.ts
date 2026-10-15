import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { getAccountDatabase } from "./db";
import type { AccountSchemaReadiness } from "./accountReadiness";
import { logEvent } from "./privateLogging";

// Owner-approved single-purpose repair, not a general migration runner.
// Approval binds the exact SQL, including the exact reviewed staff fingerprint.
export const STAFF_SIGNIN_REPAIR_DIGEST = "6f79e5ff48a9fc34ced1148865ac1740412905cd856eb602bab7b6bbf41c2560";

export async function applyApprovedStaffSigninRepair(report: AccountSchemaReadiness): Promise<boolean> {
  if (process.env.NODE_ENV !== "production" ||
      process.env.CLERK_ACCOUNT_MODE !== "existing-platform" ||
      process.env.FRESH_LAUNCH_MODE === "true" ||
      process.env.STAFF_SIGNIN_REPAIR_APPROVAL !== STAFF_SIGNIN_REPAIR_DIGEST ||
      report.missingTables.length !== 1 ||
      report.missingTables[0] !== "existing_staff_signup_exemptions" ||
      report.missingColumns.length || report.missingConstraints.length) return false;

  logEvent("auth.schema_repair", { result: "started", component: "existing_staff_signup_exemptions" });
  try {
    const statement = await readFile(resolve("staff-signin-repair.sql"), "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return readFile(resolve("dist/staff-signin-repair.sql"), "utf8");
    });
    if (createHash("sha256").update(statement).digest("hex") !== STAFF_SIGNIN_REPAIR_DIGEST) {
      logEvent("auth.schema_repair", { result: "blocked", reason: "repair-digest-mismatch" }, "error");
      return false;
    }
    // The SQL itself locks the cohort and aborts atomically on any mismatch.
    // No flag can bypass its fingerprint/count checks or re-snapshot later staff.
    await getAccountDatabase().execute(sql.raw(statement));
    logEvent("auth.schema_repair", { result: "completed", component: "existing_staff_signup_exemptions" });
    return true;
  } catch (error) {
    logEvent("auth.schema_repair", { result: "failed", reason: "repair-not-applied", error }, "error");
    return false;
  }
}
