import { randomUUID } from "node:crypto";
import { formatInTimeZone } from "date-fns-tz";
import { es } from "date-fns/locale";
import { desc, sql } from "drizzle-orm";
import { db } from "../db";
import { contests, contestParticipants, contestLeadOverrides, contestSnapshots } from "@shared/contestSchema";
import { CONTEST_ZONE, DEFAULT_CONTESTS, type Contest, type ContestData, type ContestLeadInput, type ContestView, type Participant } from "@shared/contest";
import { cohortProjection } from "./leadGeneratorReport";
import { calculateContest, type LeadOverride } from "./contestCalculation";
import { seedContestRoster } from "./contestRoster";
import { administrativeWorkStage } from "@shared/quoteAdministrativeProgression";
import { withIndividualStandings } from "@shared/contestRecognition";
import { resolvePlatformContext } from "../platformAccessPolicy";
import { getContestBranches } from "@shared/contestBranches";
import { contestAccountName } from "./contestAccountNames";

export const contestFailure = (status: number, message: string) => Object.assign(new Error(message), { status });
export const iso = (date: any) => date ? new Date(date).toISOString() : null;
export async function contestSchemaReady(tx: any = db) {
  const result = await tx.execute(sql`select count(*)::int as n from information_schema.tables
    where table_schema='public' and table_name in
    ('contests','contest_participants','contest_lead_overrides','contest_snapshots','contest_email_log')`);
  return Number(result.rows[0].n) === 5;
}
export async function contestAdmin(tx: any, userId: string, requestedRole?: string | null, readOnly = false) {
  // Roster entries are historical/contest data, not staff authority. Resolve the
  // selected current platform role; never union a second superadmin assignment.
  const { access } = await resolvePlatformContext(userId, requestedRole, readOnly || tx === db ? undefined : tx);
  return access.activePlatformRole === "super_admin" && access.effectivePermissions.includes("*");
}
export async function requireContestAdmin(tx: any, userId: string) {
  if (!await contestAdmin(tx, userId)) throw contestFailure(403, "Contest administration requires the active superadmin role");
}
export async function loadContestState(tx: any) {
  const c = await tx.select().from(contests);
  // Resolve strictly by the saved identity link, including zero-lead entrants.
  // Keep persisted roster labels as fallback; never relink by email or name.
  const p = (await tx.execute(sql`select p.id, p.email, p.name, p.kind, p.contest_id as "contestId",
    p.user_id as "userId", p.team_key as "teamKey", p.team_name as "teamName",
    p.match_status as "matchStatus", p.multiple_confirmed_by as "multipleConfirmedBy",
    p.updated_at as "updatedAt",
    ${contestAccountName("u", "")} as "accountName"
    from contest_participants p left join users u on u.id=p.user_id`)).rows
    .map(({ accountName, ...p }: any) => ({ ...p, name: accountName || p.name }));
  const branch = c.find((item: any) => item.id === "branches");
  return { contests: c.map((item: any) => ({ ...item, settings: { ...item.settings,
    ...(item.id === "branches" ? { branchCatalog: getContestBranches(item.settings, p as Participant[]) } : {}),
    goal: branch?.settings.goal ?? item.settings.goal, stretchGoal: branch?.settings.stretchGoal ?? item.settings.stretchGoal } })) as Contest[], participants: p as Participant[] };
}
export async function initializeContests(actorId: string) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-setup'))`);
    if (!await contestAdmin(tx, actorId))
      throw contestFailure(403, "Only the current superadmin can initialize contest administration");
    if ((await tx.select().from(contests)).length) throw contestFailure(409, "Contest already initialized");
    const people = (await tx.execute(sql`select id,email,${contestAccountName("users")} as name from users where is_active=true
      and exists(select 1 from user_roles r where r.user_id=users.id and r.is_active=true and r.role not in ('client','mover'))`)).rows as Array<{ id: string; email: string; name: string }>;
    const owner = people.find(p => p.id === actorId);
    if (!owner) throw contestFailure(403, "Active operator required");
    const david = people.filter(p => p.name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") === "david balderas");
    if (david.length !== 1) throw contestFailure(409, "David Balderas must match exactly one active staff account");
    await tx.insert(contests).values(DEFAULT_CONTESTS.map(c => ({ ...c, settings: { ...c.settings, ownerId: actorId } })));
    const roster = seedContestRoster(people);
    await tx.insert(contestParticipants).values([...roster, ...[owner, david[0]].map(p => ({
      id: `contest-admin:${p.id}`, contestId: "branches", userId: p.id, email: `admin:${p.id}`,
      name: p.name, teamKey: "administration", teamName: "Administración", kind: "admin", matchStatus: "matched",
    }))]);
    return { matched: roster.filter(p => p.userId).length, unmatched: roster.filter(p => !p.userId).length };
  });
}

/** Same immutable creator / earliest staff submission projection as the
 * commercial overview. Only reads quotes, inventory and stage/audit history. */
export async function loadContestLeads(tx: any, asOf: Date): Promise<ContestLeadInput[]> {
  const result = await tx.execute(sql`${cohortProjection(asOf)}
    select s."quoteId" as id,q.quote_number as reference,s."leadGeneratorId" as "generatorId",
      ${contestAccountName("u", "Sin atribuir")} as "generatorName",
      s."submittedAt" as "submittedAt",
      (select min(h.created_at) at time zone 'UTC' from quote_status_history h where h.quote_id=q.id
        and h.to_status='confirmed' and h.created_at<=${asOf}) as "programmedAt",
      (select coalesce(jsonb_agg(h.created_at at time zone 'UTC' order by h.created_at),'[]')
        from quote_status_history h where h.quote_id=q.id and h.to_status='confirmed' and h.created_at<=${asOf}) as "programmedDates",
      s."commercialStage" as stage,s."finalReview" as "finalReview",s."isPartial" as "isPartial",
      exists(select 1 from inventory_items i where i.quote_id=q.id) as inventory,
      q.contact_phone as phone,lower(trim(q.contact_email)) as email
    from submitted s join quotes q on q.id=s."quoteId" left join users u on u.id=s."leadGeneratorId"`);
  return result.rows.map((r: any) => ({
    id: r.id, reference: r.reference || r.id, generatorId: r.generatorId, generatorName: r.generatorName,
    inventory: r.inventory, phone: r.phone, email: r.email,
    stage: administrativeWorkStage(r.stage || "needs_review", { commercialStage: r.stage, isPartial: r.isPartial, finalReview: r.finalReview }),
    submittedAt: iso(r.submittedAt), programmedAt: iso(r.programmedAt), programmedDates: r.programmedDates.map(iso),
  })) as ContestLeadInput[];
}
export async function computeContest(tx: any, asOf: Date, capturedAt: Date) {
  const state = await loadContestState(tx);
  if (state.contests.length !== 2) throw contestFailure(409, "Initialize both competitions first");
  const old = (await tx.execute(sql`select data from contest_snapshots where deleted_at is null order by captured_at desc,id desc limit 1`)).rows[0]?.data as ContestData | undefined;
  const overrides = (await tx.select().from(contestLeadOverrides).orderBy(desc(contestLeadOverrides.createdAt), desc(contestLeadOverrides.id)))
    .map((o: any) => ({ ...o, createdAt: iso(o.createdAt)! })) as LeadOverride[];
  return calculateContest({ ...state, leads: await loadContestLeads(tx, asOf), overrides,
    asOf: asOf.toISOString(), capturedAt: capturedAt.toISOString(), previous: old });
}

export function projectContest(report: ContestData, viewerId: string, admin: boolean): ContestData {
  report = withIndividualStandings(report);
  if (admin) return report;
  const allowed = new Set(report.participants.filter(p => p.userId === viewerId && p.kind === "competitor")
    .map(p => `${p.contestId}:${p.teamKey}`));
  return { ...report, general: [],
    participants: report.participants.filter(p => p.userId === viewerId).map(p => ({ ...p, email: "" })),
    details: report.details.filter(d => allowed.has(`${d.contestId}:${d.teamKey}`)) };
}
export async function readContestView(viewerId: string, canInitialize: boolean, requestedRole?: string | null): Promise<ContestView> {
  return db.transaction(async tx => {
    const base: ContestView = { schemaReady: await contestSchemaReady(tx), initialized: false, canManage: false,
      canInitialize: false, viewerId, report: null, snapshots: [], selectedSnapshotId: null, unmatched: [], unassigned: [] };
    if (!base.schemaReady) return base;
    const state = await loadContestState(tx);
    base.initialized = state.contests.length === 2;
    const superadmin = await contestAdmin(tx, viewerId, requestedRole, true);
    base.canInitialize = canInitialize && superadmin && !base.initialized;
    if (!base.initialized) return base;
    base.canManage = superadmin;
    const capturedAt = new Date((await tx.execute(sql`select transaction_timestamp() as now`)).rows[0].now as string);
    const report = await computeContest(tx, capturedAt, capturedAt);
    // Current roster/authority governs access to a historical cut, never old membership.
    const accessReport = { ...report, participants: state.participants };
    base.report = projectContest(accessReport, viewerId, base.canManage);
    if (base.canManage) base.report.participants = state.participants;
    if (base.canManage) {
      base.snapshots = (await tx.execute(sql`select id,label,cut_at as "cutAt",captured_at as "capturedAt",is_final as "isFinal"
        from contest_snapshots where deleted_at is null order by captured_at desc,id desc`)).rows.map((r: any) => ({ ...r, cutAt: iso(r.cutAt), capturedAt: iso(r.capturedAt) })) as ContestView["snapshots"];
      base.unmatched = state.participants.filter(p => !p.userId && p.kind !== "admin");
      const assigned = state.participants.filter(p => p.kind !== "unassigned").map(p => p.userId).filter(Boolean);
      base.unassigned = (await tx.execute(sql`select distinct u.id as "userId",${contestAccountName("u")} as name,u.email
        from users u join user_roles ur on ur.user_id=u.id and ur.is_active=true
        where u.is_active=true and ur.role not in ('client','mover') and u.email is not null
        order by name`)).rows.filter((r: any) => !assigned.includes(r.userId)) as ContestView["unassigned"];
      // Explicitly pending roster entries (sanantonio) stay visible even with no leads.
      for (const p of state.participants.filter(p => p.kind === "unassigned" && p.userId))
        if (!base.unassigned.some(u => u.userId === p.userId)) base.unassigned.push({ userId: p.userId!, name: p.name, email: p.email });
    }
    return base;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
export async function takeContestSnapshot(actorId: string, id: string) {
  return db.transaction(async tx => {
    await requireContestAdmin(tx, actorId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-cut'))`);
    const now = new Date((await tx.execute(sql`select transaction_timestamp() as now`)).rows[0].now as string);
    const existing = (await tx.execute(sql`select id,deleted_at from contest_snapshots where id=${id}`)).rows[0];
    if (existing) {
      if (existing.deleted_at) throw contestFailure(409, "This photo was deleted; use a new operation");
      return { id };
    }
    const data = await computeContest(tx, now, now);
    data.evidenceMode = "Live standings captured at the displayed time. No historical reconstruction.";
    const label = `Foto ${formatInTimeZone(now, CONTEST_ZONE, "d MMM, h:mm a", { locale: es })}`;
    await tx.insert(contestSnapshots).values({ id, label, actorId, cutAt: now, capturedAt: now, data });
    return { id };
  }, { isolationLevel: "repeatable read" });
}
