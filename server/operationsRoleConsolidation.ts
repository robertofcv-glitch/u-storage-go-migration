import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, getAccountDatabase } from "./db";
import { activityLogs, adminPermissions, platformInvitations, platformRoleModules, platformRoles, sessions, userRoles, users } from "@shared/schema";
import { PLATFORM_ROLE_PERMISSIONS, validatePlatformRoleModules } from "@shared/platformAdmin";
import { lockReviewer, type StaffActor } from "./staffAccess";
import { platformInvitationPolicyFingerprint } from "./platformInvitationPolicy";
import { OPERATIONS_RETIRED_ACTION } from "./platformRoleRetirement";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const sorted = (values: string[]) => [...new Set(values)].sort();
const difference = (a: string[], b: string[]) => sorted(a).filter(key => !b.includes(key));

async function snapshot(tx: any) {
  const definitions = await tx.select().from(platformRoles).orderBy(platformRoles.id);
  const modules = await tx.select().from(platformRoleModules).orderBy(platformRoleModules.id);
  const assignments = await tx.select().from(userRoles).orderBy(userRoles.id);
  const invitations = await tx.select({
    id: platformInvitations.id, roleSlug: platformInvitations.roleSlug,
    roleFingerprint: platformInvitations.roleFingerprint, status: platformInvitations.status,
    deliveryStatus: platformInvitations.deliveryStatus, version: platformInvitations.version,
    expiresAt: platformInvitations.expiresAt, updatedAt: platformInvitations.updatedAt,
    // Bind changed tokens/issuers/recipients without putting them in the preview.
    authority: sql<string>`md5(concat_ws('|', token_hash, issuer_id, email))`,
  }).from(platformInvitations).orderBy(platformInvitations.id);
  const selections = await tx.select({
    id: sql<string>`md5(${sessions.sid})`,
    role: sql<string>`${sessions.sess}->>'activePlatformRole'`,
    evidence: sql<string>`md5(${sessions.sess}::text)`,
  }).from(sessions).orderBy(sessions.sid);
  const accounts = await tx.select({ id: users.id, isActive: users.isActive }).from(users).orderBy(users.id);
  const legacy = await tx.select().from(adminPermissions).orderBy(adminPermissions.id);
  const retired = await tx.select({ id: activityLogs.entityId, details: activityLogs.details })
    .from(activityLogs).where(eq(activityLogs.action, OPERATIONS_RETIRED_ACTION)).orderBy(activityLogs.id);
  const target = await tx.execute(sql`select current_database() as database, inet_server_addr()::text as server`);
  return { definitions, modules, assignments, invitations, selections, accounts, legacy, retired, target: hash(target.rows) };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
/** Exported for deterministic fixtures; production input always comes from one transaction. */
export function planOperationsConsolidation(state: Snapshot, sourceId?: string) {
  const canonical = state.definitions.find((r: any) => r.slug === "operations");
  const source = state.definitions.find((r: any) => r.id === sourceId);
  const policy = (role: any): string[] => sorted(state.modules.filter((m: any) => m.roleId === role?.id).map((m: any) => m.moduleKey));
  const reviewed = sorted(PLATFORM_ROLE_PERMISSIONS.operations);
  const candidates = state.definitions.map((role: any) => ({
    id: role.id, slug: role.slug, name: role.name, isActive: role.isActive, isSystem: role.isSystem,
    retired: state.retired.some((r: any) => r.id === role.id), modules: policy(role),
    // Discovery hint only. It cannot authorize a merge.
    nameHint: /^(operations|operaciones)$/i.test(role.name.trim()),
  }));
  const held: string[] = [];
  const review: string[] = [];
  const completed = !!source && state.retired.some((r: any) => r.id === source.id);
  if (!canonical?.isActive || !canonical.isSystem) held.push("Canonical Operations must be an active built-in definition");
  if (!source || source.id === canonical?.id || ["super_admin", "legacy_admin", "admin", "client", "mover"].includes(source?.slug))
    held.push("Select and verify an exact non-reserved duplicate definition ID");
  if (source && !completed && !source.isActive) held.push("Inactive source policy requires separate review; no access is inferred");
  if (source && source.slug in PLATFORM_ROLE_PERMISSIONS) held.push("Other built-in roles cannot be consolidated");
  const canonicalPolicy = policy(canonical), sourcePolicy = policy(source);
  if (canonical && !validatePlatformRoleModules(canonicalPolicy).valid) held.push("Canonical policy is invalid; separate policy repair review required");
  if (source && !validatePlatformRoleModules(sourcePolicy).valid) held.push("Source policy is invalid; separate policy repair review required");
  if (JSON.stringify(canonicalPolicy) !== JSON.stringify(reviewed)) review.push("Canonical policy differs from current reviewed Operations policy; it will NOT be reset");
  if (JSON.stringify(sourcePolicy) !== JSON.stringify(canonicalPolicy)) review.push("Source policy differs from canonical policy; selected-role access changes require explicit approval");
  if (source && !source.isSystem) review.push("Source is a custom definition; exact identity must be explicitly reviewed");
  const assignments = source ? state.assignments.filter((r: any) => r.role === source.slug) : [];
  const accounts = sorted(assignments.map((r: any) => r.userId)).map(userId => {
    const rows = state.assignments.filter((r: any) => r.userId === userId);
    const from = rows.filter((r: any) => r.role === source.slug);
    const to = rows.filter((r: any) => r.role === "operations");
    const migrating = !completed && from.some((r: any) => r.isActive === true);
    if (migrating && to.length && !to.some((r: any) => r.isActive === true))
      held.push(`Account ${userId}: inactive canonical assignment must not be reactivated`);
    return { userId, accountActive: state.accounts.find((r: any) => r.id === userId)?.isActive,
      sourceAssignments: from, canonicalAssignments: to,
      unrelatedAssignments: rows.filter((r: any) => ![source.slug, "operations"].includes(r.role)),
      legacyPolicy: state.legacy.find((r: any) => r.userId === userId) || null,
      mapping: migrating ? to.some((r: any) => r.isActive) ? "retain_existing_active_canonical" : "move_one_active_source"
        : "retain_inactive_history",
      selectedRoleEffect: migrating ? { before: source.isActive ? sourcePolicy : [], after: canonical?.isActive ? canonicalPolicy : [],
        added: difference(canonicalPolicy, sourcePolicy), removed: difference(sourcePolicy, canonicalPolicy) } : null };
  });
  const invitations = source ? state.invitations.filter((r: any) => r.roleSlug === source.slug).map((row: any) => {
    const outstanding = ["draft", "pending"].includes(row.status);
    if (!completed && outstanding && ["queued", "uncertain"].includes(row.deliveryStatus))
      held.push(`Invitation ${row.id}: delivery must be resolved before consolidation`);
    if (!completed && outstanding && row.roleFingerprint !== platformInvitationPolicyFingerprint(source, state.modules.filter((m: any) => m.roleId === source.id)))
      held.push(`Invitation ${row.id}: stored approved policy no longer matches source`);
    return { ...row, mapping: outstanding ? "canonical_policy_keep_token_and_expiry_increment_version" : "retain_historical_reference" };
  }) : [];
  const selections = state.selections.filter((r: any) => r.role === source?.slug);
  const report = { version: 1, target: state.target, sourceId: source?.id || null, canonicalId: canonical?.id || null,
    candidates, reviewedPolicy: reviewed, canonicalPolicy, sourcePolicy,
    differences: { canonicalVsReviewed: { added: difference(canonicalPolicy, reviewed), removed: difference(reviewed, canonicalPolicy) },
      sourceToCanonical: { added: difference(canonicalPolicy, sourcePolicy), removed: difference(sourcePolicy, canonicalPolicy) } },
    accounts, invitations, selections, sessionPolicy: "Retired selected roles fail closed; explicitly select an assigned role again",
    historicalPolicy: "Inactive assignments, closed invitations, access-request review notes and all prior audit records remain unchanged",
    held: sorted(held), review, completed };
  // Bind all account authority and references, not just a count or permission diff.
  const affected = new Set(accounts.map(account => account.userId));
  return { ...report, digest: hash({ report,
    definitions: state.definitions.filter((r: any) => [source?.id, canonical?.id].includes(r.id)),
    modules: state.modules.filter((r: any) => [source?.id, canonical?.id].includes(r.roleId)),
    assignments: state.assignments.filter((r: any) => affected.has(r.userId)),
  }) };
}

export async function previewOperationsConsolidation(sourceId?: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    return planOperationsConsolidation(await snapshot(tx), sourceId);
  });
}

/** Operator-only: deliberately not a startup migration or HTTP endpoint. */
export async function applyOperationsConsolidation(actor: StaffActor, approval: {
  sourceId: string; digest: string; confirmDuplicateIdentity: boolean; approvePolicyDifferences?: boolean;
}) {
  return getAccountDatabase().transaction(async tx => {
    await tx.execute(sql`lock table users, user_roles, admin_permissions, platform_roles, platform_role_modules,
      platform_invitations, sessions, activity_logs in share row exclusive mode`);
    await lockReviewer(tx, actor);
    const state = await snapshot(tx);
    const plan = planOperationsConsolidation(state, approval.sourceId);
    if (plan.completed) {
      const previous = state.retired.find((row: any) => row.id === approval.sourceId);
      if ((previous?.details as any)?.approvedDigest !== approval.digest) throw new Error("Review a fresh dry run");
      return { alreadyApplied: true };
    }
    if (plan.digest !== approval.digest) throw new Error("State changed; review a fresh dry run");
    if (!approval.confirmDuplicateIdentity || plan.held.length ||
        (plan.review.length && !approval.approvePolicyDifferences))
      throw new Error("Explicit target-specific identity/policy review required: " + [...plan.held, ...plan.review].join("; "));
    const source = state.definitions.find((r: any) => r.id === approval.sourceId)!;
    const canonical = state.definitions.find((r: any) => r.id === plan.canonicalId)!;
    for (const account of plan.accounts) {
      const active = account.sourceAssignments.filter((r: any) => r.isActive === true);
      if (!active.length) continue;
      for (const row of active) await tx.update(userRoles).set({ isActive: false }).where(eq(userRoles.id, row.id));
      if (!account.canonicalAssignments.some((r: any) => r.isActive === true)) {
        // Move one grant with its original provenance, never reactivate an inactive grant.
        await tx.update(userRoles).set({ role: "operations", isActive: true }).where(eq(userRoles.id, active[0].id));
      }
    }
    const fingerprint = platformInvitationPolicyFingerprint(canonical, state.modules.filter((m: any) => m.roleId === canonical.id));
    for (const row of plan.invitations.filter((r: any) => ["draft", "pending"].includes(r.status))) {
      await tx.update(platformInvitations).set({ roleSlug: "operations", roleFingerprint: fingerprint,
        version: row.version + 1, updatedAt: new Date() }).where(eq(platformInvitations.id, row.id));
    }
    // Keep explicit stale selections: auth returns no permissions rather than
    // falling back to another, potentially more privileged, assigned role.
    await tx.update(platformRoles).set({ isActive: false, updatedBy: actor.id, updatedAt: new Date() }).where(eq(platformRoles.id, source.id));
    await tx.insert(activityLogs).values({ userId: actor.id, actorRole: "admin", action: OPERATIONS_RETIRED_ACTION,
      entityType: "platform_role", entityId: source.id,
      details: { approvedDigest: approval.digest, approval, before: plan, canonicalSlug: "operations" } });
    return { alreadyApplied: false, digest: plan.digest };
  });
}
