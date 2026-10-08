import { previewPlatformRoleReconciliation } from "../server/platformRoleReconciliation";
import { pool } from "../server/db";

// Read-only by construction. Application is a separate, reviewed operator step.
try {
  console.log(JSON.stringify(await previewPlatformRoleReconciliation(), null, 2));
} finally {
  await pool.end();
}
