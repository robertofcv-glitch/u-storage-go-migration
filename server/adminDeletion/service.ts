import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { clerkClient } from "@clerk/express";
import { getTableName } from "drizzle-orm";
import { platformRoles as platformRoleDefinitions, platformRoleModules } from "@shared/schema";
import type { DeletionKind, DeletionMode, DeletionPreview } from "@shared/adminDeletion";
import { pool as readPool } from "../db";
import { getPlatformAdminAccess } from "../authMiddleware";
import { buildDeletionPlan, applyDeletionPlan, deletionMetadata, lockDeletionTables, type DeletionPlan } from "./plan";
import { DeletionError, ident } from "./policy";
import { deletionSchemaReady } from "./schema";

export type DeletionActor = { id: string; activeRole?: string; impersonating?: boolean };
type Token = { kind: DeletionKind; mode: DeletionMode; id: string; actor: string; digest: string; expires: number };
type OperationDetails = { subjects: string[]; providerDeleted: string[]; finalDigest: string; affected: DeletionPreview["affected"] };
const secret = () => {
  if (!process.env.SESSION_SECRET) throw new DeletionError("DELETION_NOT_READY", 503);
  return process.env.SESSION_SECRET;
};
function sign(value: string) { return createHmac("sha256", secret()).update(value).digest("base64url"); }
function issueToken(actor: DeletionActor, plan: DeletionPlan) {
  const body = Buffer.from(JSON.stringify({ kind: plan.preview.kind, id: plan.preview.id,
    actor: actor.id, mode: plan.preview.mode || "ordinary", digest: plan.digest, expires: Date.now() + 15 * 60_000 } satisfies Token)).toString("base64url");
  return `${body}.${sign(body)}`;
}
function verifyToken(value: string, actor: DeletionActor, kind: DeletionKind, id: string): Token {
  try {
    const [body, signature, extra] = value.split(".");
    const expected = Buffer.from(sign(body)), actual = Buffer.from(signature);
    if (extra || actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new Error("signature");
    const parsed: Token = JSON.parse(Buffer.from(body, "base64url").toString());
    if (parsed.kind !== kind || parsed.id !== id || parsed.actor !== actor.id || parsed.expires < Date.now())
      throw new Error("scope");
    return parsed;
  } catch {
    throw new DeletionError("REFRESH_PREVIEW");
  }
}

/** A dedicated writer is never exposed to other routes or the general pool. */
export class AdminDeletionService {
  private writer?: Pool;
  constructor(private deleteIdentity: (subject: string) => Promise<unknown> = subject => clerkClient.users.deleteUser(subject),
    private providerTimeoutMs = 15_000) {}
  private async deleteMappedIdentity(subject: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.deleteIdentity(subject),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new DeletionError("IDENTITY_DELETION_UNCERTAIN", 503)), this.providerTimeoutMs);
        }),
      ]);
    } finally { if (timer) clearTimeout(timer); }
  }
  private getWriter() {
    return this.writer ||= new Pool({ connectionString: process.env.DATABASE_URL, max: 3,
      connectionTimeoutMillis: 10_000, statement_timeout: 15_000, idleTimeoutMillis: 5_000 });
  }
  async close() { await this.writer?.end(); }
  async authorized(actor: DeletionActor) {
    if (!actor.id || actor.impersonating) return false;
    const { rows: [user] } = await readPool.query("SELECT is_active FROM users WHERE id=$1", [actor.id]);
    if (!user?.is_active) return false;
    const access = await getPlatformAdminAccess(actor.id, actor.activeRole);
    return access.activePlatformRole === "super_admin" && access.effectivePermissions.includes("*");
  }
  private async requireActor(actor: DeletionActor) {
    if (!await this.authorized(actor)) throw new DeletionError("SUPERADMIN_REQUIRED", 403);
    if (!deletionSchemaReady()) throw new DeletionError("DELETION_SCHEMA_NOT_READY", 503);
    secret();
  }
  private async transaction<T>(client: PoolClient, actor: DeletionActor, action: () => Promise<T>) {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL lock_timeout='3s'");
      // The SQL role-authority helper is optional on the live database: Publish
      // does not install functions, and calling a missing one fails every
      // deletion with SQLSTATE 42883. Use it when installed; otherwise the
      // superadmin check below runs under the share locks on the actor's
      // account, roles and role definitions taken here.
      const { rows: [authority] } = await client.query(
        "SELECT to_regprocedure('public.platform_lock_authority(text,text,text[])') IS NOT NULL AS installed");
      if (authority?.installed) {
        await client.query("SELECT platform_lock_authority($1,$2,$3::text[])", [actor.id, actor.activeRole || null, ["*"]]);
      } else {
        await client.query("SELECT set_config('app.platform_role',$1,true)", [actor.activeRole || ""]);
      }
      await client.query("SELECT id FROM users WHERE id=$1 FOR SHARE", [actor.id]);
      await client.query("SELECT id FROM admin_permissions WHERE user_id=$1 FOR SHARE", [actor.id]);
      await client.query("SELECT id FROM user_roles WHERE user_id=$1 FOR SHARE", [actor.id]);
      await client.query(`SELECT id FROM ${ident(getTableName(platformRoleDefinitions))} FOR SHARE`);
      await client.query(`SELECT role_id FROM ${ident(getTableName(platformRoleModules))} FOR SHARE`);
      await this.requireActor(actor);
      await client.query("SELECT set_config('app.quote_actor',$1,true)", [actor.id]);
      const result = await action();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  private async lockedPlan(client: PoolClient, actor: DeletionActor, kind: DeletionKind, id: string, mode: DeletionMode = "ordinary") {
    if (mode === "production_test") {
      const { testCleanupReady } = await import("./testCleanup");
      if (!await testCleanupReady(client)) throw new DeletionError("TEST_CLEANUP_GUARDS_NOT_READY", 503);
      await client.query("SELECT public.quote_test_cleanup_lock()");
    }
    const metadata = await deletionMetadata(client);
    await lockDeletionTables(client, kind, metadata.edges, metadata.columns);
    const lockedMetadata = await deletionMetadata(client);
    // A new FK committed between discovery and locking must never use an old
    // allowlist traversal. Refresh rather than permitting an unseen cascade.
    if (JSON.stringify(metadata.edges) !== JSON.stringify(lockedMetadata.edges) ||
      JSON.stringify([...metadata.columns].sort()) !== JSON.stringify([...lockedMetadata.columns].sort()))
      throw new DeletionError("REFRESH_PREVIEW");
    return buildDeletionPlan(client, kind, id, actor.id, lockedMetadata, mode);
  }
  async preview(actor: DeletionActor, kind: DeletionKind, id: string, mode: DeletionMode = "ordinary"): Promise<DeletionPreview> {
    await this.requireActor(actor);
    if (mode === "production_test" && kind !== "quotes") throw new DeletionError("INVALID_DELETION_MODE", 400);
    const client = await readPool.connect();
    try {
      await client.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
      const plan = await buildDeletionPlan(client, kind, id, actor.id, undefined, mode);
      await client.query("COMMIT");
      return { ...plan.preview, previewToken: issueToken(actor, plan) };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  async remove(actor: DeletionActor, kind: DeletionKind, id: string,
    input: { previewToken: string; confirmation: string; reason: string; mode?: DeletionMode; testNoRealMoney?: boolean; productionAcknowledged?: boolean }) {
    await this.requireActor(actor);
    const token = verifyToken(input.previewToken, actor, kind, id);
    const mode = input.mode || "ordinary";
    if ((token.mode || "ordinary") !== mode) throw new DeletionError("REFRESH_PREVIEW");
    if (mode === "production_test" && (kind !== "quotes" || input.testNoRealMoney !== true || input.productionAcknowledged !== true))
      throw new DeletionError("TEST_ATTESTATION_REQUIRED", 400);
    if (!input.reason.trim() || input.reason.length > 240) throw new DeletionError("REASON_REQUIRED", 400);
    const client = await this.getWriter().connect();
    let held = false;
    try {
      // The session lock spans committed recovery checkpoints and provider calls.
      // A concurrent delete gets a conflict; it never repeats provider work.
      const { rows: [lock] } = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS held", [`admin-delete:${kind}:${id}`]);
      if (!lock.held) throw new DeletionError("DELETION_IN_PROGRESS");
      held = true;
      const preparation = await this.transaction(client, actor, async () => {
        const { rows: [completed] } = await client.query(
          "SELECT id,state FROM admin_deletion_operations WHERE kind=$1 AND target_id=$2", [kind, id]);
        if (completed?.state === "completed") return { completed: true as const };
         const plan = await this.lockedPlan(client, actor, kind, id, mode);
        if (input.confirmation !== plan.preview.confirmationText) throw new DeletionError("CONFIRMATION_MISMATCH", 400);
        if (plan.digest !== token.digest) throw new DeletionError("REFRESH_PREVIEW");
        if (!plan.preview.canDelete) throw new DeletionError("DELETION_BLOCKED");
         if (mode === "production_test") {
           // SQL independently locks, classifies evidence and checks current
           // superadmin authority; this is not a caller-controlled bypass flag.
           await client.query("SELECT public.quote_test_cleanup_authorize($1,$2,$3,$4,$5,$6,$7)",
             [randomUUID(), id, actor.id, input.reason.trim(), input.confirmation, plan.digest,
               JSON.stringify({ testNoRealMoney: input.testNoRealMoney, productionAcknowledged: input.productionAcknowledged })]);
           await applyDeletionPlan(client, plan);
           return { completed: true as const };
         }
        if (kind !== "users" || !plan.subjects.length) {
          const operationId = randomUUID();
          await client.query(`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
            VALUES($1,$2,$3,$4,'completed',$5,$6)`, [operationId, kind, id, actor.id, input.reason.trim(),
            JSON.stringify({ affected: plan.preview.affected, evidenceDigest: plan.digest,
              retained: plan.preview.dependencies?.filter(entry => entry.disposition === "retain")
                .map(entry => ({ key: entry.key, count: entry.count })),
              ...(kind === "quotes" ? { originalQuoteReference: plan.root.quote_number || id } : {}) })]);
          await applyDeletionPlan(client, plan);
          return { completed: true as const };
        }
        const { rows: [existing] } = await client.query(
          "SELECT * FROM admin_deletion_operations WHERE kind=$1 AND target_id=$2 FOR UPDATE", [kind, id]);
        if (existing && JSON.stringify(existing.details.subjects) !== JSON.stringify(plan.subjects))
          throw new DeletionError("IDENTITY_CHANGED_REVIEW_REQUIRED");
        await client.query("UPDATE users SET is_active=false WHERE id=$1", [id]);
        const preparedPlan = await buildDeletionPlan(client, kind, id, actor.id);
        const details: OperationDetails = {
          subjects: plan.subjects, providerDeleted: existing?.details.providerDeleted || [],
          finalDigest: preparedPlan.digest, affected: plan.preview.affected,
        };
        const operationId = existing?.id || randomUUID();
        if (existing) {
          await client.query(`UPDATE admin_deletion_operations SET state='provider_pending',actor_id=$2,reason=$3,
            details=$4,updated_at=now() WHERE id=$1`, [operationId, actor.id, input.reason.trim(), JSON.stringify(details)]);
        } else {
          await client.query(`INSERT INTO admin_deletion_operations(id,kind,target_id,actor_id,state,reason,details)
            VALUES($1,$2,$3,$4,'provider_pending',$5,$6)`,
            [operationId, kind, id, actor.id, input.reason.trim(), JSON.stringify(details)]);
        }
        return { completed: false as const, operationId, details };
      });
      if (preparation.completed) return { deleted: true, kind, id };
      const { details, operationId } = preparation;
      try {
        for (const subject of details.subjects) {
          if (details.providerDeleted.includes(subject)) continue;
          await this.requireActor(actor);
          // Never search Clerk by email: remove only the mapped verified subject.
          try { await this.deleteMappedIdentity(subject); }
          catch (error: any) {
            if (error?.status !== 404) throw new DeletionError("PROVIDER_DELETE_REQUIRES_REVIEW", 503);
          }
          details.providerDeleted.push(subject);
          await client.query("UPDATE admin_deletion_operations SET details=$2,updated_at=now() WHERE id=$1",
            [operationId, JSON.stringify(details)]);
        }
        await client.query("UPDATE admin_deletion_operations SET state='provider_deleted',updated_at=now() WHERE id=$1", [operationId]);
        await this.transaction(client, actor, async () => {
          const current = await this.lockedPlan(client, actor, kind, id);
          if (current.digest !== details.finalDigest || !current.preview.canDelete)
            throw new DeletionError("RELATED_RECORDS_CHANGED_REVIEW_REQUIRED");
          await applyDeletionPlan(client, current);
          await client.query("UPDATE admin_deletion_operations SET state='completed',updated_at=now() WHERE id=$1", [operationId]);
        });
      } catch (error) {
        // Persist uncertainty. Do not reactivate an account whose provider
        // deletion might have succeeded, and do not retry it in a background job.
        await client.query("UPDATE admin_deletion_operations SET state='review',updated_at=now() WHERE id=$1", [operationId]);
        throw error;
      }
      return { deleted: true, kind, id };
    } finally {
      if (held) await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`admin-delete:${kind}:${id}`]);
      client.release();
    }
  }
}
export const adminDeletionService = new AdminDeletionService();
