import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { correctionDependencyDdl } from "./lib/scheduled-correction-schema.mjs";

// Text-only, reviewed DEVELOPMENT schema candidate. Never an app/startup hook.
// The agent applies it only to managed development after read-only preflight;
// production tables are exclusively carried by the normal Publish schema diff.
const source = execFileSync(process.execPath, ["node_modules/drizzle-kit/bin.cjs", "export",
  "--dialect", "postgresql", "--schema", "./shared/schema.ts"], { encoding: "utf8", maxBuffer: 10_000_000 });
const ddl = "BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n" +
  correctionDependencyDdl(source) + "\nCOMMIT;\n";
const directory = "generated-artifacts/scheduled-correction-schema";
await mkdir(directory, { recursive: true });
await writeFile(`${directory}/development-only.sql`, ddl);
console.log(`Prepared DEVELOPMENT-ONLY candidate: ${directory}/development-only.sql`);
console.log(`SHA-256: ${createHash("sha256").update(ddl).digest("hex")}`);
console.log("No database connection made. Do not execute this file against production.");
