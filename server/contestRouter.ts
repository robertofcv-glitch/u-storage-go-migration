import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { requireAuth, requireAdmin, requirePlatformPermission, getCallerUserId, isAdminImpersonating } from "./authMiddleware";
import { contests, contestParticipants, contestLeadOverrides, contestSnapshots } from "@shared/contestSchema";
import { CONTEST_ZONE, isAnzuresOnlyParticipant } from "@shared/contest";
import { contestFailure, contestSchemaReady, takeContestSnapshot, initializeContests, readContestView, requireContestAdmin, iso } from "./services/contestStore";
import { contestBoundary } from "./services/contestCalculation";
import type { ContestData } from "@shared/contest";
import { buildContestWorkbook } from "./services/contestExport";
import { previewContestEmail, sendContestPreview, sendContestTest } from "./services/contestEmail";
import { readGenericAudience } from "./services/contestGenericRecipients";
import { withIndividualStandings } from "@shared/contestRecognition";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import { contestDeliveryFailure } from "./services/contestDeliveryDiagnostics";
import { cleanContestBranchName, getContestBranches, normalizeContestBranchName } from "@shared/contestBranches";

const contestId = z.enum(["branches", "call_center"]);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s =>
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s);
const settings = z.object({
  startDate: day.nullable(), endDate: day.nullable(),
  minLeads: z.number().int().min(0).max(100000).nullable(), minPoints: z.number().int().min(0).max(100000).nullable(),
  prize: z.number().min(0).max(1000000), stretchPrize: z.number().min(0).max(1500000),
  goal: z.number().int().positive().max(100000), stretchGoal: z.number().int().positive().max(100000),
  individualPrize: z.number().min(0).max(1500000).nullable().optional(),
}).strict().refine(s => (!s.startDate && !s.endDate) || (!!s.startDate && !!s.endDate && s.startDate <= s.endDate),
  "Set both dates in order, or leave both pending").refine(s => s.stretchGoal > s.goal, "Stretch goal must exceed activation goal");
const member = z.object({
  userId: z.string().min(1).max(160), teamKey: z.string().trim().min(1).max(100),
  teamName: z.string().trim().min(1).max(150), kind: z.enum(["competitor", "manager", "unassigned"]),
  confirmMultiple: z.boolean().optional(), reason: z.string().trim().min(5).max(1000).optional(),
  email: z.string().email().max(250).optional(),
});
export function contestRouter() {
  const router = Router();
  router.use("/admin/contests", requireAuth, requireAdmin, requirePlatformPermission("module:quotes", { moduleOnly: true }),
    requirePlatformPermission(SALES_SECTIONS.overview),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      if (req.method !== "GET" && isAdminImpersonating(req)) return res.status(403).json({ message: "No contest writes while impersonating" });
      // Only the shared live leaderboard remains available to ordinary readers.
      // Protect administrative reads too: snapshots, exports and staff emails.
      const liveRead = req.method === "GET" && (req.path === "/" || req.path === "");
      if (!liveRead && ((req as any).platformAdminAccess?.activePlatformRole !== "super_admin" ||
        !(req as any).platformAdminAccess?.effectivePermissions?.includes("*") || isAdminImpersonating(req)))
        return res.status(403).json({ message: "Contest configuration is available only to the active superadmin role" });
      next();
    });
  const handle = (fn: (req: any, res: any) => Promise<any>) => async (req: any, res: any) => {
    try { await fn(req, res); }
    catch (e: any) {
      const status = e instanceof z.ZodError ? 400 : e.status || 503;
      if (req.path === "/admin/contests/emails/test") {
        if (e.supportReference) return res.status(status).json({ message: e.message, supportReference: e.supportReference });
        const diagnostic = contestDeliveryFailure(e, e.supportReference, "prepare");
        return res.status(status).json({ message: e.status && status < 500 ? e.message : diagnostic.reason,
          supportReference: diagnostic.supportReference });
      }
      res.status(status).json({ message: e instanceof z.ZodError ? e.issues.map((i: any) => i.message).join("; ") :
        e.status ? e.message : "Contest data unavailable. Check the five-table schema release; no quotes were changed.",
        ...(e.existingBranch ? { existingBranch: e.existingBranch } : {}) });
    }
  };
  const actor = (req: any) => getCallerUserId(req)!;
  const mutation = async <T>(req: any, fn: (tx: any) => Promise<T>) => db.transaction(async tx => {
    await requireContestAdmin(tx, actor(req)); return fn(tx);
  });
  router.get("/admin/contests", handle(async (req, res) => {
    res.json(await readContestView(actor(req), req.platformAdminAccess?.activePlatformRole === "super_admin",
      req.platformAdminAccess?.activePlatformRole));
  }));
  router.post("/admin/contests/initialize", handle(async (req, res) => {
    if (req.platformAdminAccess?.activePlatformRole !== "super_admin") throw contestFailure(403, "Only the owner can initialize contest administration");
    if (!await contestSchemaReady()) throw contestFailure(409, "Contest schema must be released first");
    res.json(await initializeContests(actor(req)));
  }));
  router.put("/admin/contests/:id/settings", handle(async (req, res) => {
    const id = contestId.parse(req.params.id), body = z.object({ version: z.number().int(), settings }).strict().parse(req.body);
    if (id === "branches" && (!body.settings.startDate || !body.settings.endDate)) throw contestFailure(400, "Branch dates are required");
    res.json(await mutation(req, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-settings'))`);
      const current = (await tx.select().from(contests).where(eq(contests.id, id)))[0];
      if (!current || current.version !== body.version) throw contestFailure(409, "Settings changed; refresh before saving");
      const roster = await tx.select().from(contestParticipants);
      await tx.update(contests).set({ settings: { ...current.settings, ...body.settings, ownerId: current.settings.ownerId,
        ...(id === "branches" ? { branchCatalog: getContestBranches(current.settings, roster) } : {}) },
        version: current.version + 1, updatedAt: new Date() }).where(eq(contests.id, id));
      return { success: true };
    }));
  }));
  router.post("/admin/contests/branches", handle(async (req, res) => {
    const body = z.object({ name: z.string().trim().min(1).max(150) }).strict().parse(req.body);
    res.json(await mutation(req, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-settings'))`);
      const current = (await tx.select().from(contests).where(eq(contests.id, "branches")))[0];
      if (!current) throw contestFailure(409, "Primero configura el reto / Initialize the challenge first");
      const catalog = getContestBranches(current.settings, await tx.select().from(contestParticipants));
      const name = cleanContestBranchName(body.name);
      const existingBranch = catalog.find(branch => normalizeContestBranchName(branch.name) === normalizeContestBranchName(name));
      if (existingBranch) throw Object.assign(contestFailure(409,
        `Esta sucursal ya existe; selecciónala / This branch already exists; select it: ${existingBranch.name}`), { existingBranch });
      const branch = { key: `challenge-${randomUUID()}`, name };
      await tx.update(contests).set({ settings: { ...current.settings, branchCatalog: [...catalog, branch] },
        version: current.version + 1, updatedAt: new Date() }).where(eq(contests.id, "branches"));
      return { branch };
    }));
  }));
  const saveParticipant = async (req: any, create: boolean) => {
    const body = create ? member.extend({ contestId, email: z.string().email().max(250) }).strict().parse(req.body)
      : member.extend({ contestId: contestId.optional() }).strict().parse(req.body);
    return mutation(req, async tx => {
      // Catalog, settings and roster writes share one lock: no JSON update may
      // discard a concurrently created branch or a retained legacy destination.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-settings'))`);
      const person = (await tx.execute(sql`select u.id,u.email,coalesce(nullif(trim(u.full_name),''),
        nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),'Sin nombre') as name
        from users u where u.id=${body.userId} and u.is_active=true
        and exists(select 1 from user_roles r where r.user_id=u.id and r.is_active=true and r.role not in ('client','mover'))`)).rows[0];
      if (!person) throw contestFailure(400, "Choose an active registered staff account");
      const existing = create ? null : (await tx.select().from(contestParticipants).where(eq(contestParticipants.id, req.params.id)))[0];
      if (!create && (!existing || existing.kind === "admin")) throw contestFailure(400, "Participant not editable");
      if (existing && existing.userId && existing.userId !== body.userId)
        throw contestFailure(409, "La cuenta cambió; vuelve a seleccionarla / Membership account mismatch");
      const id = create ? randomUUID() : existing.id;
      const cId = body.contestId ?? existing.contestId;
      const local = String(person.email).trim().toLowerCase().split("@")[0];
      const agents = ["fcervantes", "ggarcia", "aaguilar"];
      if (agents.includes(local) && (cId !== "call_center" || body.kind === "manager"))
        throw contestFailure(400, "The three named call center agents belong only to Call center");
      if (local === "ccarvajal" && (cId !== "call_center" || body.kind !== "manager"))
        throw contestFailure(400, "The call center manager does not compete");
      if (!agents.includes(local) && local !== "ccarvajal" && cId !== "branches")
        throw contestFailure(400, "Only the three named agents may compete in Call center");
      if (isAnzuresOnlyParticipant(person.email, person.name) && (cId !== "branches" || body.teamKey !== "branch-6"))
        throw contestFailure(400, "Pablo Cárdenas belongs only to Anzures - Polanco");
      const roster = await tx.select().from(contestParticipants);
      const branchContest = (await tx.select().from(contests).where(eq(contests.id, "branches")))[0];
      if (!branchContest) throw contestFailure(409, "Initialize the challenge first");
      const catalog = getContestBranches(branchContest.settings, roster);
      const destination = catalog.find(branch => branch.key === body.teamKey);
      if (cId === "branches" && !destination)
        throw contestFailure(400, "Sucursal desconocida; selecciona una sucursal guardada / Unknown branch; select a saved branch");
      if (cId === "call_center" && body.teamKey !== (local === "ccarvajal" ? "manager" : local))
        throw contestFailure(400, "Select the named call center account's own team");
      const sameTeam = roster.find((p: any) => p.id !== id && p.userId === body.userId &&
        p.contestId === cId && p.teamKey === body.teamKey);
      if (sameTeam) {
        if (create && sameTeam.kind === body.kind) return { success: true, id: sameTeam.id };
        throw contestFailure(409, "La cuenta ya pertenece a la sucursal destino / Account already belongs to the destination branch");
      }
      const others = roster.filter((p: any) =>
        p.id !== id && p.userId === body.userId && p.kind === "competitor");
      const owner = branchContest.settings.ownerId;
      const preservesApprovedMultiple = existing?.userId === body.userId && existing.kind === "competitor" &&
        existing.contestId === "branches" && cId === "branches" && others.length === 1 &&
        others[0].contestId === "branches" && !!(existing.multipleConfirmedBy || others[0].multipleConfirmedBy);
      if (others.length && body.kind === "competitor" && !preservesApprovedMultiple &&
        !(actor(req) === owner && body.confirmMultiple && body.reason))
        throw contestFailure(409, "Owner confirmation and reason required for multiple teams");
      if (others.length >= 2 && body.kind === "competitor") throw contestFailure(409, "A user may belong to at most two branches");
      // A person may join two branches only; never both competitions.
      if (others.some((p: any) => p.contestId !== cId) && body.kind === "competitor")
        throw contestFailure(409, "A user cannot compete in both competitions");
      const values = { userId: person.id, email: String(person.email).toLowerCase().trim().replace("@u-ustorage.", "@u-storage."),
        name: person.name, teamKey: body.teamKey, teamName: cId === "branches" ? destination!.name : local === "ccarvajal" ? "Call center" : local,
        kind: body.kind, matchStatus: "manual",
        multipleConfirmedBy: preservesApprovedMultiple ? existing.multipleConfirmedBy :
          others.length ? `${actor(req)}: ${body.reason}` : null, updatedAt: new Date() };
      if (create) await tx.insert(contestParticipants).values({ id, contestId: cId, ...values });
      else await tx.update(contestParticipants).set({ contestId: cId, ...values }).where(eq(contestParticipants.id, id));
      // Persist compatibility destinations as soon as the roster is edited.
      await tx.update(contests).set({ settings: { ...branchContest.settings, branchCatalog: catalog } })
        .where(eq(contests.id, "branches"));
      return { success: true, id };
    });
  };
  router.post("/admin/contests/participants", handle(async (req, res) => { res.json(await saveParticipant(req, true)); }));
  router.put("/admin/contests/participants/:id", handle(async (req, res) => { res.json(await saveParticipant(req, false)); }));
  router.post("/admin/contests/overrides", handle(async (req, res) => {
    const body = z.object({ contestId, leadId: z.string().min(1).max(160), excluded: z.boolean(), reason: z.string().trim().min(5).max(1000) }).strict().parse(req.body);
    res.json(await mutation(req, async tx => {
      await tx.insert(contestLeadOverrides).values({ ...body, excluded: Number(body.excluded), id: randomUUID(), actorId: actor(req) });
      return { success: true };
    }));
  }));
  router.post("/admin/contests/snapshots", handle(async (req, res) => {
    const body = z.object({ id: z.string().uuid() }).strict().parse(req.body);
    res.json(await takeContestSnapshot(actor(req), body.id));
  }));
  router.get("/admin/contests/snapshots/:id.xlsx", handle(async (req, res) => {
    const photo = await mutation(req, async tx => {
      const row = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, z.string().uuid().parse(req.params.id))))[0];
      if (!row || row.deletedAt) throw contestFailure(404, "Photo not found");
      return row;
    });
    const buffer = await buildContestWorkbook(photo.data as ContestData, photo.label, photo.isFinal);
    res.set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.set("Content-Disposition", `attachment; filename="reto-${photo.id}.xlsx"`);
    res.send(Buffer.from(buffer as ArrayBuffer));
  }));
  router.get("/admin/contests/snapshots/:id", handle(async (req, res) => {
    res.json(await mutation(req, async tx => {
      const row = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, z.string().uuid().parse(req.params.id))))[0];
      if (!row || row.deletedAt) throw contestFailure(404, "Photo not found");
      return { id: row.id, label: row.label, cutAt: iso(row.cutAt), capturedAt: iso(row.capturedAt), isFinal: row.isFinal, data: withIndividualStandings(row.data as ContestData) };
    }));
  }));
  router.patch("/admin/contests/snapshots/:id", handle(async (req, res) => {
    const body = z.object({ label: z.string().trim().min(1).max(100).optional(), isFinal: z.boolean().optional() }).strict().parse(req.body);
    res.json(await mutation(req, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('year-end-contest-cut'))`);
      const id = z.string().uuid().parse(req.params.id);
      const row = (await tx.select().from(contestSnapshots).where(eq(contestSnapshots.id, id)))[0];
      if (!row || row.deletedAt) throw contestFailure(404, "Photo not found");
      if (body.isFinal) {
        const data = row.data as ContestData;
        if (data.contests.some(c => Date.parse(data.asOf) < contestBoundary(c.effectiveEnd, true)))
          throw contestFailure(409, "Final result must be a photo taken after the contest ends");
        await tx.update(contestSnapshots).set({ isFinal: false });
      }
      await tx.update(contestSnapshots).set(body).where(eq(contestSnapshots.id, id));
      return { success: true };
    }));
  }));
  router.delete("/admin/contests/snapshots/:id", handle(async (req, res) => {
    res.json(await mutation(req, async tx => {
      const id = z.string().uuid().parse(req.params.id);
      // Hide the photo, preserving its frozen evidence and all email delivery logs.
      await tx.update(contestSnapshots).set({ deletedAt: new Date(), isFinal: false }).where(eq(contestSnapshots.id, id));
      return { success: true };
    }));
  }));
  router.get("/admin/contests/emails/recipients", handle(async (req, res) => {
    const snapshotId = z.string().uuid().parse(req.query.snapshotId);
    res.json(await readGenericAudience(actor(req), snapshotId));
  }));
  router.post("/admin/contests/emails/preview", handle(async (req, res) => {
    const body = z.object({ snapshotId: z.string().uuid(), contestId,
      participantIds: z.union([z.literal("all"), z.array(z.string().min(1).max(200)).max(200)]),
      cc: z.array(z.string().trim().toLowerCase().email().max(250)).max(20).default([]),
      subject: z.string().trim().max(500).regex(/^[^\r\n]*$/).optional(),
      intro: z.string().trim().max(1500).optional(),
      genericRecipientIds: z.union([z.literal("all"), z.array(z.string().min(1).max(200)).max(1000)]).default([]),
    }).strict().parse(req.body);
    res.json(await previewContestEmail(actor(req), body.snapshotId, body.contestId, body.participantIds, body.cc,
      { subject: body.subject, intro: body.intro, genericRecipientIds: body.genericRecipientIds }, (req as any).clerkVerifiedEmail));
  }));
  router.post("/admin/contests/emails/test", handle(async (req, res) => {
    const body = z.object({ previewToken: z.string().uuid(), recipientId: z.string().min(1).max(200), key: z.string().uuid(),
      testEmails: z.array(z.string().trim().toLowerCase().email().max(250)).max(20).optional() }).strict().parse(req.body);
    res.json(await sendContestTest(actor(req), body.previewToken, body.recipientId, body.testEmails, body.key, (req as any).clerkVerifiedEmail));
  }));
  router.post("/admin/contests/emails/send", handle(async (req, res) => {
    const body = z.object({ previewToken: z.string().uuid(), key: z.string().uuid(),
      contentRevision: z.string().length(64), confirm: z.literal(true) }).strict().parse(req.body);
    res.json(await sendContestPreview(actor(req), body.previewToken, body.contentRevision, body.confirm));
  }));
  return router;
}
