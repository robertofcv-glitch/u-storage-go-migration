import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { users, userRoles, adminPermissions, platformRoles, platformRoleModules, activityLogs, quotes } from "@shared/schema";
import { resolvePlatformContext } from "./platformAccessPolicy";
import { requireAdmin, requireAdminPermission, requirePlatformPermission } from "./authMiddleware";
import { roleImpact, updateManagedRole } from "./platformRoleManagement";
import { platformPolicyStream } from "./platformPolicyStream";
import { quoteAuditContext } from "./quoteAuditContext";
import { hasPlatformManagement, PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_CAPABILITIES } from "@shared/platformAdmin";

test("current role is authoritative across requests, streams, transactional locks and installed SQL", { timeout: 60_000 }, async t => {
  const root = "authority_root", recipient = "authority_recipient", legacyOnly = "authority_legacy";
  await db.insert(users).values([{ id: root }, { id: recipient }, { id: legacyOnly }]);
  const [custom] = await db.insert(platformRoles).values({ slug: "authority_custom", name: "A custom role" }).returning();
  await db.insert(userRoles).values([
    { userId: root, role: "super_admin" }, // No generic admin marker is needed.
    { userId: recipient, role: custom.slug }, { userId: legacyOnly, role: "admin" },
  ]);
  await db.insert(adminPermissions).values([
    { userId: root, isSuperAdmin: false }, { userId: recipient, isSuperAdmin: true, canManageQuotes: false },
    { userId: legacyOnly, isSuperAdmin: true, canManageQuotes: true },
  ]);
  await db.insert(platformRoleModules).values({ roleId: custom.id, moduleKey: "module:quotes" });
  const [rootDefinition] = await db.select().from(platformRoles).where(eq(platformRoles.slug, "super_admin"));
  // Real retained policies can have redundant module rows beside explicit '*'.
  // They must not veto the wildcard or require historical root flags.
  await db.insert(platformRoleModules).values({ roleId: rootDefinition.id, moduleKey: "module:quotes" });
  const actor = { id: root, activeRole: "super_admin" };
  const edit = async (modules: string[], extra = {}) => {
    const { role } = await db.transaction(tx => roleImpact(tx, custom.id));
    return updateManagedRole(actor, custom.id, { revision: role.revision, modules, ...extra });
  };
  const app = express();
  app.use((req: any, _res, next) => {
    req.clerkLocalUserId = req.get("x-actor") || recipient;
    req.session = { activePlatformRole: req.get("x-role") || custom.slug };
    quoteAuditContext.run({ actorId: req.clerkLocalUserId, platformRole: req.session.activePlatformRole,
      platformRequirements: new Set() }, next);
  });
  app.get("/read", requireAdmin, requirePlatformPermission("module:quotes"), (_req, res) => res.sendStatus(204));
  app.post("/command", requireAdmin, requirePlatformPermission("module:quotes"),
    requireAdminPermission("canManageQuotes"), async (_req, res) => {
      try {
        await db.transaction(async tx => {
          await tx.insert(activityLogs).values({ userId: recipient, action: "authority.synthetic_command" });
        });
        res.sendStatus(204);
      } catch (error: any) { res.status(403).json({ message: error.cause?.message || error.message }); }
    });
  app.get("/stream", platformPolicyStream);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const request = (path: string, method = "GET", headers = {}) => fetch(origin + path, { method, headers });
  try {
    await t.test("contradictory legacy flags neither grant nor veto actions; custom roles need no built-in marker", async () => {
      assert.equal((await request("/read")).status, 204);
      assert.equal((await request("/command", "POST")).status, 403);
      assert.deepEqual((await resolvePlatformContext(legacyOnly)).access.effectivePermissions, []);
      assert.deepEqual((await resolvePlatformContext(root, "super_admin")).access.effectivePermissions, ["*"]);
      await edit(["module:quotes", "action:quotes:manage"]);
      const command = await request("/command", "POST");
      assert.equal(command.status, 204, await command.text());
      await db.update(adminPermissions).set({ canManageQuotes: true }).where(eq(adminPermissions.userId, recipient));
      await edit(["module:quotes"]);
      assert.equal((await request("/command", "POST")).status, 403);
    });
    await t.test("two simultaneous sessions receive committed grants and revocations within two seconds", async () => {
      await edit(["module:quotes"]);
      const controllers = [new AbortController(), new AbortController()];
      // Connections are short-lived by design; reconnect like EventSource does
      // (the server advertises retry: 500) and keep the last revision seen.
      const open = async (controller: AbortController) => {
        const response = await fetch(origin + "/stream", { signal: controller.signal });
        assert.equal(response.status, 200);
        return response.body!.getReader();
      };
      const sessions = await Promise.all(controllers.map(async controller =>
        ({ controller, reader: await open(controller), revision: "" })));
      const readers = sessions;
      const nextPolicy = async (session: typeof sessions[number]) => {
        let body = "";
        const deadline = performance.now() + 4000;
        while (true) {
          const match = body.match(/event: policy\ndata: (\{.*?\})\n\n/);
          if (match) {
            const { revision } = JSON.parse(match[1]);
            body = body.slice(body.indexOf(match[0]) + match[0].length);
            if (revision !== session.revision) { session.revision = revision; return match[0]; }
            continue;
          }
          const remaining = deadline - performance.now();
          if (remaining <= 0) throw new Error("Policy notice timeout");
          const chunk = await Promise.race([session.reader.read(),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Policy notice timeout")), remaining))]);
          if (chunk.done) {
            await new Promise(resolve => setTimeout(resolve, 500));
            session.reader = await open(session.controller);
            continue;
          }
          body += new TextDecoder().decode(chunk.value);
        }
      };
      try {
        await Promise.all(readers.map(nextPolicy));
        // A connection ends on its own well before an alerting latency budget.
        const started = performance.now();
        const probe = await open(new AbortController());
        while (!(await probe.read()).done) { /* drain */ }
        assert.ok(performance.now() - started < 2200, "policy stream connections stay well inside the 3 s latency budget");
        for (const modules of [["module:quotes", "action:quotes:manage"], []]) {
          await edit(modules);
          const committed = performance.now();
          const updates = await Promise.all(readers.map(nextPolicy));
          const elapsed = performance.now() - committed;
          t.diagnostic(`Two connected synthetic sessions observed committed policy change in ${Math.round(elapsed)} ms`);
          assert.ok(elapsed < 2000, `Policy delivery took ${elapsed} ms`);
          assert.ok(updates.every(body => !body.includes("module:quotes")), "notices are not permission grants");
          assert.equal((await request("/read")).status, modules.length ? 204 : 403);
          assert.equal((await request("/command", "POST")).status, modules.length ? 204 : 403);
        }
      } finally { controllers.forEach(controller => controller.abort()); }
    });
    await t.test("a command and policy edit serialize without rewriting committed evidence", async () => {
      await edit(["module:quotes", "action:quotes:manage"]);
      let entered!: () => void, release!: () => void;
      const ready = new Promise<void>(r => { entered = r; });
      const proceed = new Promise<void>(r => { release = r; });
      const command = db.transaction(async tx => {
        const { access } = await resolvePlatformContext(recipient, custom.slug, tx);
        assert.ok(hasPlatformManagement(access.effectivePermissions, "action:quotes:manage"));
        entered();
        await proceed;
        await tx.insert(activityLogs).values({ userId: recipient, action: "authority.locked_command" });
      });
      await ready;
      let editDone = false;
      const change = edit([]).then(() => { editDone = true; });
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.equal(editDone, false, "edit cannot pass a command holding its policy");
      release();
      await Promise.all([command, change]);
      assert.deepEqual((await resolvePlatformContext(recipient, custom.slug)).access.effectivePermissions, []);
      assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "authority.locked_command"))).length, 1);
    });
    await t.test("installed guard functions use current selected-role actions, not historical flags", async () => {
      for (const file of ["0017_quote_commercial_foundation", "0063_commercial_outcomes", "0064_unresolved_quote_intake",
        "0072_review_entry_ownership", "0075_assisted_initial_owner", "0020_quote_finance",
        "0021_toku_payments", "0023_quote_additional_charges", "0077_current_platform_role_guards"]) {
        await pool.query(await readFile(`migrations/${file}.sql`, "utf8"));
      }
      await pool.query(await readFile("migrations/0077_current_platform_role_guards.sql", "utf8"));
      const catalog = await pool.query("select platform_known_permission_keys() as keys");
      assert.deepEqual(catalog.rows[0].keys.sort(), [...new Set([
        ...PLATFORM_ADMIN_ALL_PERMISSIONS, PLATFORM_CAPABILITIES.ASSISTED_QUOTES])].sort());
      const functions = await pool.query(`select proname,prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname in ('guard_quote_commercial_write','guard_quote_receipt',
          'guard_quote_refund','guard_quote_closure_action','guard_additional_charge','quote_unresolved_initialization_allowed')`);
      assert.equal(functions.rows.length, 6);
      assert.ok(functions.rows.every(row => !row.prosrc.includes("admin_permissions")));
      await edit(["module:quotes", "action:quotes:manage"]);
      const connection = await pool.connect();
      await connection.query("begin");
      try {
        await connection.query("select platform_lock_authority($1,$2,$3)", [recipient, custom.slug, ["module:quotes", "action:quotes:manage"]]);
        assert.equal((await connection.query("select platform_quote_owner_eligible($1) as allowed", [recipient])).rows[0].allowed, true);
      } finally { await connection.query("rollback"); connection.release(); }
      await edit(["module:quotes"]);
      assert.equal((await pool.query("select platform_quote_owner_eligible($1) as allowed", [recipient])).rows[0].allowed, false);
      await assert.rejects(pool.query("select platform_lock_authority($1,$2,$3)", [
        recipient, custom.slug, ["module:quotes", "action:quotes:manage"]]), /required action/);
    });
    await t.test("installed guards enforce creator-only capture and explicit cross-lead management", async () => {
      await edit(["module:quotes", "capability:quotes:assisted"]);
      const ownId = "authority-own-capture", otherId = "authority-other-capture";
      const create = (actorId: string, platformRole: string, id: string) =>
        quoteAuditContext.run({ actorId, platformRole, platformRequirements: new Set(["module:quotes"]) },
          () => db.insert(quotes).values({ id, isPartial: true, quoteOrigin: "assisted",
            fromAddress: "Synthetic pickup", toAddress: "Synthetic destination", homeSize: "studio",
            serviceMode: "general_point_to_point",
            createdByAdminId: actorId, actingEmployeeId: actorId }).catch((error: any) => {
              throw new Error(`Installed capture guard rejected fixture: ${error.cause?.message || error.message}`);
            }));
      await create(recipient, custom.slug, ownId);
      await create(root, "super_admin", otherId);
      const missingCreator = `capture-no-creator-${Date.now()}`;
      await db.insert(quotes).values({ id: missingCreator, isPartial: true, quoteOrigin: "assisted",
        fromAddress: "Synthetic pickup", toAddress: "Synthetic destination", homeSize: "studio",
        serviceMode: "general_point_to_point", createdByAdminId: null });
      const attempt = async (id: string, child = false) => {
        const connection = await pool.connect();
        try {
          await connection.query("BEGIN");
          await connection.query("SELECT set_config('app.quote_actor',$1,true),set_config('app.platform_role',$2,true)",
            [recipient, custom.slug]);
          await connection.query(child
            ? "INSERT INTO inventory_items(quote_id,item_name) VALUES ($1,'Synthetic scope probe')"
            : "UPDATE quotes SET client_notes='authority-scope-probe' WHERE id=$1", [id]);
        } finally {
          await connection.query("ROLLBACK");
          connection.release();
        }
      };
      await attempt(ownId);
      await attempt(ownId, true);
      await assert.rejects(attempt(otherId), /Capture is limited/);
      await assert.rejects(attempt(otherId, true), /Capture is limited/);
      await assert.rejects(attempt(missingCreator), /Capture is limited/);
      await edit(["module:quotes", "action:quotes:manage"]);
      await attempt(otherId);
      await attempt(otherId, true);
      await edit(["action:quotes:manage"]);
      assert.equal((await pool.query("SELECT platform_quote_owner_eligible($1) AS allowed", [recipient])).rows[0].allowed, false);
      await assert.rejects(attempt(otherId), /Capture is limited/);
      await edit(["module:quotes"]);
    });
    await t.test("multiple assignments never form a union or replace a revoked selection", async () => {
      await db.insert(userRoles).values({ userId: recipient, role: "super_admin" });
      assert.deepEqual((await resolvePlatformContext(recipient)).access.effectivePermissions, []);
      assert.deepEqual((await resolvePlatformContext(recipient, custom.slug)).access.effectivePermissions, ["module:quotes"]);
      await db.update(userRoles).set({ isActive: false }).where(and(eq(userRoles.userId, recipient), eq(userRoles.role, custom.slug)));
      assert.equal((await resolvePlatformContext(recipient, custom.slug)).access.activePlatformRole, null);
      assert.deepEqual((await resolvePlatformContext(recipient, custom.slug)).access.effectivePermissions, []);
    });
    await t.test("a live database without the SQL helper keeps staff saves working under the route's current-role check", async () => {
      // Publish never installs functions; the live database lacked this helper,
      // so every staff transaction failed with SQLSTATE 42883.
      await pool.query("ALTER FUNCTION platform_lock_authority(text,text,text[]) RENAME TO synthetic_absent_lock_authority");
      try {
        const before = (await db.select().from(activityLogs).where(eq(activityLogs.action, "authority.synthetic_command"))).length;
        assert.equal((await request("/command", "POST", { "x-actor": root, "x-role": "super_admin" })).status, 204);
        assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "authority.synthetic_command"))).length, before + 1);
        // Historical flags alone still grant nothing; the application check denies.
        assert.equal((await request("/command", "POST", { "x-actor": legacyOnly, "x-role": "admin" })).status, 403);
        assert.equal((await db.select().from(activityLogs).where(eq(activityLogs.action, "authority.synthetic_command"))).length, before + 1);
      } finally {
        await pool.query("ALTER FUNCTION synthetic_absent_lock_authority(text,text,text[]) RENAME TO platform_lock_authority");
      }
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
