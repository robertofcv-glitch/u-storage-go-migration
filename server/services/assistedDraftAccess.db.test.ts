import test from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "../db";
import { users, userRoles, platformRoles, platformRoleModules, quotes } from "@shared/schema";
import { assertAssistedDraftAccess, assertAssistedDiscardAccess, canAccessQuoteDraft, canDiscardAssistedDraft } from "./assistedDraftClosure";

test("started drafts allow Sales collaboration, keep discard creator-only, and fail closed on unavailable access evidence", async () => {
  try {
    await db.insert(users).values([{ id: "draft-owner" }, { id: "other-sales" }]);
    const [role] = await db.insert(platformRoles).values({ slug: "draft-access-sales", name: "Draft sales" }).returning();
    await db.insert(platformRoleModules).values({ roleId: role.id, moduleKey: "module:quotes" });
    await db.insert(userRoles).values([
      { userId: "draft-owner", role: role.slug }, { userId: "other-sales", role: role.slug },
      { userId: "draft-owner", role: "admin" }, { userId: "other-sales", role: "admin" },
    ]);
    await db.insert(quotes).values({ id: "owned-draft", fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
      homeSize: "studio", serviceMode: "ordinary", quoteOrigin: "assisted", isPartial: true, createdByAdminId: "draft-owner" });
    await assertAssistedDraftAccess("owned-draft", "draft-owner", role.slug);
    // Reproduce compatibility skew without changing or omitting authorization.
    await db.execute(sql`alter table quotes rename column admin_notes to unrelated_notes_not_installed`);
    try {
      await assert.rejects(db.select().from(quotes).where(eq(quotes.id, "owned-draft")),
        "the previous full-row access projection fails on an unrelated missing field");
      await assertAssistedDraftAccess("owned-draft", "draft-owner", role.slug);
      await assertAssistedDraftAccess("owned-draft", "other-sales", role.slug);
      await assert.rejects(assertAssistedDiscardAccess("owned-draft", "other-sales", role.slug),
        (error: any) => error.code === "ASSISTED_DISCARD_FORBIDDEN");
      await assert.rejects(assertAssistedDraftAccess("missing-draft", "draft-owner", role.slug),
        (error: any) => error.code === "DRAFT_NOT_FOUND");
    } finally { await db.execute(sql`alter table quotes rename column unrelated_notes_not_installed to admin_notes`); }
    await db.execute(sql`alter table quotes rename column created_by_admin_id to unavailable_creator_evidence`);
    try {
      await assert.rejects(assertAssistedDraftAccess("owned-draft", "draft-owner", role.slug),
        "missing ownership evidence must never authorize access");
    } finally { await db.execute(sql`alter table quotes rename column unavailable_creator_evidence to created_by_admin_id`); }
    const staff = { actorId: "other-sales", sales: true, superadmin: false };
    assert.equal(canAccessQuoteDraft({ quoteOrigin: "public", createdByAdminId: null }, staff), true);
    assert.equal(canAccessQuoteDraft({ quoteOrigin: "assisted", createdByAdminId: "draft-owner" }, staff), true);
    assert.equal(canAccessQuoteDraft({ quoteOrigin: "unknown", createdByAdminId: null }, staff), true);
    assert.equal(canAccessQuoteDraft({ quoteOrigin: "public", createdByAdminId: null }, { ...staff, sales: false }), false);
    assert.equal(canDiscardAssistedDraft({ quoteOrigin: "assisted", createdByAdminId: "draft-owner" }, staff), false);
    assert.equal(canDiscardAssistedDraft({ quoteOrigin: "public", createdByAdminId: null }, { ...staff, superadmin: true }), false);
  } finally { await pool.end(); }
});
