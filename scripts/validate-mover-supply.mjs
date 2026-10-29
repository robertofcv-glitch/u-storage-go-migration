import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

// A single reproducible packet, not a second fixture/migration mechanism.
// run-isolated-tests owns disposable databases, credential stripping and transport denial.
const files = [
  "server/moverSupply.integration.test.ts",
  "server/membershipOnboarding.integration.test.ts",
  "server/membershipOnboarding.browser.test.ts",
  "server/moverSetup.integration.test.ts",
  "server/moverSetup.browser.test.ts",
  "server/services/moverLifecycle.db.test.ts",
  "server/partnerDocuments.integration.test.ts",
  "server/partnerDocuments.browser.test.ts",
  "server/services/partnerDocuments.db.test.ts",
  "server/moverWorkspace.integration.test.ts",
  "server/moverWorkspace.browser.test.ts",
  "server/operationsResources.integration.test.ts",
  "server/operationsPartners.integration.test.ts",
  "server/companyAuthorization.test.ts",
  "server/partnerTeam.integration.test.ts",
  "server/fleetCompatibility.integration.test.ts",
  "server/fleetVehicleCreation.integration.test.ts",
  "server/sourcingCompatibility.integration.test.ts",
  "server/sourcing.integration.test.ts",
  "server/sourcingBidding.integration.test.ts",
  "server/sourcing.browser.test.ts",
  "server/sourcingBidding.browser.test.ts",
  "server/moverWork.integration.test.ts",
  "server/moverWork.browser.test.ts",
  "server/partnerJobs.integration.test.ts",
  "server/partnerJobs.browser.test.ts",
  "server/services/dispatchService.integration.test.ts",
  "server/services/personnel.db.test.ts",
  "server/services/vehicleAvailability.db.test.ts",
  "server/services/vehicleAvailability.migration.test.ts",
  "server/vehicleAvailability.integration.test.ts",
  "server/services/finalOffers.db.test.ts",
  "server/services/quoteFinance.db.test.ts",
  "server/moverFinance.integration.test.ts",
  "server/moverFinance.browser.test.ts",
  "server/moverQuality.integration.test.ts",
  "server/moverQuality.browser.test.ts",
];
mkdirSync(".local/state", { recursive: true });
const result = spawnSync("flock", ["-x", ".local/state/browser-validation.lock",
  process.execPath, "scripts/run-isolated-tests.mjs", ...files], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
