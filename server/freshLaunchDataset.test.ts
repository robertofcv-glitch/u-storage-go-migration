import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { db, pool } from "./db";
import { classifyTable, keepTables, transformTables, excludeTables } from "../scripts/fresh-launch-policy.mjs";
import { inventory, prepare } from "../scripts/prepare-fresh-launch.mjs";
import { initializeSetup } from "../scripts/initialize-fresh-launch.mjs";
import { platformSecrets, users } from "@shared/schema";

test("exhaustive allowlist is disjoint; new tables and nonpublic schemas fail closed", () => {
  const all = [...keepTables,...transformTables,...excludeTables];
  assert.equal(new Set(all).size,all.length);
  assert.equal(classifyTable("public","unknown_customers"),"BLOCKED");
  assert.equal(classifyTable("private","inventory_categories"),"BLOCKED");
  assert.equal(classifyTable("drizzle","__drizzle_migrations"),"keep-schema-history");
  assert.equal(classifyTable("public","company_migration_markers"),"exclude");
});
test("credential storage exports only the billing enum; historical records never exported", async () => {
  await db.insert(platformSecrets).values([
    {key:"anthropic_credential_source",value:"anthropic_direct",provider:"anthropic"},
    {key:"synthetic-provider-key",value:"NEVER_COPY_THIS_FIXTURE",provider:"synthetic"},
  ]);
  await db.insert(users).values({email:"old@example.test",password:"synthetic-old-password"});
  const client = new pg.Client({connectionString:process.env.DATABASE_URL});
  await client.connect();
  // Fixture runner's safety marker is intentionally unclassified. It must
  // block export until explicitly removed in this disposable test only.
  const blocked = await inventory(client);
  await assert.rejects(prepare(client,blocked,blocked.digest));
  await client.query("ROLLBACK");
  await client.query("DROP TABLE isolated_test_marker");
  const manifest = await inventory(client);
  const bundle = await prepare(client,manifest,manifest.digest);
  assert.deepEqual(bundle.data["public.platform_secrets"].map((r:any)=>r.key),["anthropic_credential_source"]);
  assert.equal(bundle.data["public.users"],undefined);
  assert.equal(JSON.stringify(bundle).includes("NEVER_COPY_THIS_FIXTURE"),false);
  await assert.rejects(initializeSetup(client,bundle,manifest,{initializationApproved:false}));
  await client.query("ROLLBACK");
  await client.end();
});
test.after(async()=>{await pool.end();});
