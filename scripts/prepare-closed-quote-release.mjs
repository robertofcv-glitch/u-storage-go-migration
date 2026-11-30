// Generates operator files only. Never imports a database module or connects.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createClosedQuoteConsolePackage } from "../server/adminDeletion/closedQuoteConsolePackage.ts";

const directory = "generated-artifacts/closed-quote-release";
const sql = await createClosedQuoteConsolePackage();
const sha256 = createHash("sha256").update(sql).digest("hex");
const instructions = `# Closed-quote safeguards: operator package

Status: PREPARED, NOT INSTALLED IN PRODUCTION.

This package installs protections for two separate admin actions:
- Permanent removal of an eligible production-test quote.
- Returning an eligible mistaken Cerrada – Programada closure to Enviada al cliente.

It does not delete/correct quotes or services, edit business records, grant roles,
enable providers, create/alter managed tables, or publish the application.
The installation marker is configuration metadata, not a business correction.

## Required order
1. Publish the prepared main source and managed development schema normally.
   Do NOT choose overwrite-data or approve unexpected drops/renames.
2. Ask the agent to verify the production prerequisites and the released source.
   The nine new supporting/audit tables must be present first. The agent performs
   the read-only checks; the owner does not need to write inspection queries.
3. After approval of this exact package/target, open this project's Database tool,
   choose Production for u-storage-go.com.mx, then My Data → SQL console.
4. Enable Editing. Paste ALL of install-guards.sql into a fresh editor and run the
   complete package once. Do not select/run just a fragment.
5. If any error appears, stop and share the error. Do not remove checks, disable
   triggers, run old migrations, or edit quote statuses directly in SQL.
6. Turn Enable Editing off. The agent must independently verify both contracts.
7. Only then inspect the superadmin UI. Any actual deletion or reversal requires
   its own selected quote/service, reason and irreversible confirmation.

Installation is atomic: cleanup first, then scheduled correction, with timeouts,
target checks, retained-history/current-role checks and drift refusal. A verified
rerun leaves existing objects unchanged. A failure rolls back both installations.

Target: THIS PROJECT'S Production environment; database neondb, role neondb_owner.
These names alone do not uniquely identify the target. Never share credentials.
SQL SHA-256: ${sha256}

## Admin actions after installation
- Delete a TEST quote: open its permanent-cleanup dialog and select
  “Eliminar prueba de producción”. Real financial/provider/performed-service
  evidence remains protected. Preview first; setup does not authorize deletion.
- Reverse a mistaken scheduled closure: open the quote as the actual
  Superadministrador, without impersonation, and select “Regresar a Enviada”.
  Review both quote/USG folios. This retains the quote and commercial history,
  but permanently removes the eligible mistaken service and its owned operational
  records. Follow the dialog's exact phrase and reason requirements.
- These actions are separate. Never delete a quote merely to reverse its stage.

See docs/closed-quote-release.md for preparation evidence and limitations.
`;
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/install-guards.sql`, sql);
await writeFile(`${directory}/README.md`, instructions);
await writeFile(`${directory}/manifest.json`, JSON.stringify({
  purpose: "installation-only",
  productionInstalled: false,
  database: "neondb",
  role: "neondb_owner",
  sqlSha256: sha256,
  sqlBytes: Buffer.byteLength(sql),
  requiredAction: "Publish managed schema, verify production, approve exact target/package, then operator SQL console",
}, null, 2) + "\n");
console.log(`Prepared ${directory}/install-guards.sql (${Buffer.byteLength(sql)} bytes)`);
console.log(`SHA-256 ${sha256}`);
console.log("No database connections or production changes were made by this generator.");
