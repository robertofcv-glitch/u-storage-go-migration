import { previewOperationsConsolidation } from "../server/operationsRoleConsolidation";
import { pool } from "../server/db";

// No mutation flag. Inspect all definitions first, then pass the exact discovered ID.
try {
  console.log(JSON.stringify(await previewOperationsConsolidation(process.argv[2]), null, 2));
} finally {
  await pool.end();
}
