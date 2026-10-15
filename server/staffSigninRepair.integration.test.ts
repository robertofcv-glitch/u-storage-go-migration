import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { db, pool } from "./db";
import { users, userRoles } from "@shared/schema";
import { existingAccountSchemaReady } from "./accountReadiness";

test("approved staff-signin repair is atomic, cohort-guarded and never re-snapshots later staff", async () => {
  const productionSql = await readFile("staff-signin-repair.sql", "utf8");
  const approvedFingerprint = "dfb5583e4bc93a1b43f63a9ecb9995e0";
  const staff = await db.insert(users).values(Array.from({ length: 12 }, (_, i) => ({
    email: `existing-staff-${i}@example.test`,
  }))).returning();
  const [client] = await db.insert(users).values({ email: "new-client@example.test" }).returning();
  await db.insert(userRoles).values([
    ...staff.slice(0, 11).map(user => ({ userId: user.id, role: "admin" })),
    { userId: client.id, role: "client" },
  ]);
  const fingerprint = (await pool.query(
    "SELECT md5(string_agg(id, ',' ORDER BY id)) AS value FROM users WHERE id = ANY($1::varchar[])",
    [staff.map(user => user.id)],
  )).rows[0].value;
  // Synthetic identifiers only: never run the production cohort against tests.
  const fixtureSql = productionSql.replace(approvedFingerprint, fingerprint);
  const originalRoles = (await pool.query("SELECT * FROM user_roles ORDER BY id")).rows;
  try {
    await pool.query("DROP TABLE existing_staff_signup_exemptions");
    assert.equal(await existingAccountSchemaReady(), false);
    await assert.rejects(pool.query(fixtureSql), /cohort changed/);
    assert.equal((await pool.query(
      "SELECT to_regclass('public.existing_staff_signup_exemptions') AS t",
    )).rows[0].t, null);
    await db.insert(userRoles).values({ userId: staff[11].id, role: "operations" });
    // Correct count but wrong identities is also rejected, without creating a table.
    await assert.rejects(pool.query(productionSql), /cohort changed/);
    assert.equal((await pool.query(
      "SELECT to_regclass('public.existing_staff_signup_exemptions') AS t",
    )).rows[0].t, null);

    const beforeUsers = (await pool.query("SELECT * FROM users ORDER BY id")).rows;
    const beforeRoles = (await pool.query("SELECT * FROM user_roles ORDER BY id")).rows;
    await pool.query(fixtureSql);
    assert.equal(await existingAccountSchemaReady(), true);
    const exemptions = (await pool.query(
      "SELECT user_id FROM existing_staff_signup_exemptions ORDER BY user_id",
    )).rows.map(row => row.user_id);
    assert.deepEqual(exemptions, staff.map(user => user.id).sort());
    assert.equal(exemptions.includes(client.id), false);
    assert.deepEqual((await pool.query("SELECT * FROM users ORDER BY id")).rows, beforeUsers);
    assert.deepEqual((await pool.query("SELECT * FROM user_roles ORDER BY id")).rows, beforeRoles);
    assert.ok(beforeRoles.length > originalRoles.length);

    // A rerun cannot exempt a newly promoted client, even after cohort changes.
    await db.insert(userRoles).values({ userId: client.id, role: "admin" });
    await pool.query(fixtureSql);
    const afterRerun = (await pool.query(
      "SELECT user_id FROM existing_staff_signup_exemptions ORDER BY user_id",
    )).rows.map(row => row.user_id);
    assert.deepEqual(afterRerun, exemptions);
    await assert.rejects(pool.query(
      "INSERT INTO existing_staff_signup_exemptions(user_id) VALUES ('nonexistent')",
    ), (error: any) => error.code === "23503");
  } finally {
    await pool.end();
  }
});
