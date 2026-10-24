// SELECT-only against the configured target. Never initializes app routes,
// migrations, workers or the request writer. Do not log connection details.
import { db, pool } from "../server/db";
import { inspectAssistedDiscardReadiness } from "../server/services/assistedDiscardReadiness";
try {
  console.log(JSON.stringify(await inspectAssistedDiscardReadiness(db), null, 2));
} finally {
  await pool.end();
}
