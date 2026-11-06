import { mkdir, writeFile } from "node:fs/promises";
import { db, pool } from "../server/db";
import { prepareClassificationBackfill, renderClassificationBackfill } from "../server/services/quoteClassificationBackfill";

// Read-only preparation only. Never executes the generated data update.
// The operator must confirm that the configured connection is the intended
// environment; no production credential discovery or alternate URL is provided.
// Usage: node --import tsx scripts/prepare-quote-classification-backfill.ts ACTOR_ID QUOTE_ID [QUOTE_ID ...]
const [actorId, ...quoteIds] = process.argv.slice(2);
const directory = ".migration-private/quote-classification-backfill";
try {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(`${directory}/review.json`, JSON.stringify({ prepared: false, applied: false }), { mode: 0o600 });
  await writeFile(`${directory}/review.sql`, "-- Preparation not complete. No update is authorized.\n", { mode: 0o600 });
  if (!actorId || !quoteIds.length) throw new Error("Actor and selected quote IDs are required");
  const result = await db.transaction(tx => prepareClassificationBackfill(tx, actorId, quoteIds),
    { isolationLevel: "repeatable read", accessMode: "read only" });
  await writeFile(`${directory}/review.json`, JSON.stringify(result, null, 2), { mode: 0o600 });
  // A zero-eligible preview overwrites any stale artifact with a non-executable
  // notice; it must never leave an earlier batch looking like current approval.
  await writeFile(`${directory}/review.sql`, result.plan ? renderClassificationBackfill(result.plan)
    : "-- No eligible quotes in this reviewed selection. No update was generated.\n", { mode: 0o600 });
  console.log(JSON.stringify({ prepared: true, eligible: result.plan?.rows.length || 0,
    excluded: result.excluded.length, applied: false, reviewDirectory: directory }));
} catch {
  console.error("Backfill preparation failed. Verify target, superadmin, selected IDs and commercial schema/guards. No data was changed and previous review files are not valid for this attempt.");
  process.exitCode = 1;
} finally { await pool.end(); }
