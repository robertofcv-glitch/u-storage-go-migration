import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

// Bounded acceptance batches share the existing browser lock. The isolated
// runner, not this entry point, owns credentials, transport and disposable DBs.
const batches = {
  portal: [
    "server/activatedMoverPortal.browser.test.ts",
    "server/partnerCapabilityRefresh.browser.test.ts",
    "server/moverSetup.browser.test.ts",
    "server/vehicleAvailability.browser.test.ts",
    "server/personnel.browser.test.ts",
  ],
  authority: [
    "server/moverOperatingAccess.integration.test.ts",
    "server/activeMoverAuthority.integration.test.ts",
    "server/moverSetup.integration.test.ts",
    "server/moverWorkspace.integration.test.ts",
    "server/partnerTeam.integration.test.ts",
    "server/moverSupply.integration.test.ts",
  ],
  sourcing: [
    "server/sourcing.integration.test.ts",
    "server/sourcing.browser.test.ts",
    "server/sourcingBidding.integration.test.ts",
    "server/sourcingBidding.browser.test.ts",
  ],
  operations: [
    "server/moverWorkspace.browser.test.ts",
    "server/moverWork.integration.test.ts",
    "server/moverWork.browser.test.ts",
    "server/services/vehicleAvailability.db.test.ts",
    "server/vehicleAvailability.integration.test.ts",
    "server/services/dispatchService.integration.test.ts",
    "server/services/serviceExecution.db.test.ts",
    "server/moverFinance.integration.test.ts",
    "server/moverFinance.browser.test.ts",
  ],
};
const selected = process.argv.slice(2);
if (!selected.length || selected.some(name => !Object.hasOwn(batches, name))) {
  console.error(`Choose one or more acceptance batches: ${Object.keys(batches).join(", ")}`);
  process.exit(2);
}
mkdirSync(".local/state", { recursive: true });
for (const name of selected) {
  console.log(`Activated Mover acceptance: ${name}`);
  const result = spawnSync("flock", ["-x", ".local/state/browser-validation.lock",
    process.execPath, "scripts/run-isolated-tests.mjs", ...batches[name]], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
