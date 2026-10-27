// SELECT-only against the configured target. Never initializes app routes,
// migrations, workers or the request writer. Do not log connection details.
import { db, pool } from "../server/db";
import { inspectAssistedDiscardReadiness } from "../server/services/assistedDiscardReadiness";
try {
  const assisted = await inspectAssistedDiscardReadiness(db);
  const allOrigins = await inspectAssistedDiscardReadiness(db, true);
  console.log(JSON.stringify({ ...assisted, allOrigins: {
    schemaReady: allOrigins.schemaReady, writable: allOrigins.writable,
    blockers: allOrigins.blockers, targetFingerprint: allOrigins.targetFingerprint,
  } }, null, 2));
} finally {
  await pool.end();
}
