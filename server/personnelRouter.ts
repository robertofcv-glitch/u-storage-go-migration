import type { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { partnerCrews, personnelAllocations, quotes } from "@shared/schema";
import { requireCompanyPermission } from "./companyAuthorization";
import { getActiveUserId } from "./authMiddleware";
import { allocationChange, replacePersonnel, safePerson, savePerson, validateRoster, changePersonnelWindow, PersonnelError } from "./services/personnel";
import { requirePartnerPersonnelSchema } from "./partnerTeamReadiness";
import { weeklyHoursSchema } from "@shared/personnel";
import { requireFleetReadSchema, requirePersonnelCommandSchema } from "./fleetReadiness";

const date = z.coerce.date();
const allocation = z.object({ crewId: z.string().min(1), vehicleId: z.string().min(1), kind: z.enum(["regular", "temporary"]),
  startsAt: date, endsAt: date.nullable().optional(), replacesCrewId: z.string().nullable().optional(), reason: z.string().trim().min(1).max(1000) });
const roster = z.object({ moverProfileId: z.string().min(1), vehicleIds: z.array(z.string()).min(1),
  quoteId: z.string().optional(), crewIds: z.array(z.string()).optional(), startsAt: date, endsAt: date, requiredCount: z.number().int().min(0).max(100).optional() });
export function registerPersonnelRoutes(r: Router, admin: any[], errors: (res: any, e: any) => any) {
  const handle = (fn: (req: any, res: any) => Promise<any>) => async (req: any, res: any) => { try { await fn(req, res); } catch (e) { errors(res, e); } };
  r.get("/partner/dispatch/personnel", requireCompanyPermission("fleet:manage"), requireFleetReadSchema("personnel"), handle(async (req, res) =>
    res.json(await db.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, req.company.id)))));
  r.get("/partner/dispatch/personnel-schedules", requireCompanyPermission("availability:manage"), requireFleetReadSchema("personnel"), handle(async (req, res) =>
    res.json(await db.select({ id: partnerCrews.id, weeklyHours: partnerCrews.weeklyHours }).from(partnerCrews).where(eq(partnerCrews.moverProfileId, req.company.id)))));
  r.patch("/partner/dispatch/personnel/:id/schedule", requireCompanyPermission("availability:manage"), requirePersonnelCommandSchema("personnel-command"), handle(async (req, res) => {
    const { weeklyHours } = z.object({ weeklyHours: weeklyHoursSchema.nullable() }).parse(req.body);
    const row = await savePerson(req.company.id, getActiveUserId(req)!, req.params.id, { weeklyHours }, "Weekly hours edit");
    res.json({ id: row.id, weeklyHours: row.weeklyHours });
  }));
  r.get("/partner/dispatch/personnel-allocations", requireCompanyPermission("company:read"), requireFleetReadSchema("allocations"), handle(async (req, res) => {
    const rows = await db.select().from(personnelAllocations).where(eq(personnelAllocations.companyId, req.company.id));
    // Calendar/dispatch viewers can see resource relations, not HR notes or actors.
    const manage = req.companyPermissions.includes("fleet:manage");
    res.json(rows.map(row => manage ? row : { ...row, reason: undefined, actorId: undefined }));
  }));
  for (const preview of [true, false])
    r.post(`/partner/dispatch/personnel-allocations${preview ? "/preview" : ""}`, requireCompanyPermission("fleet:manage"), requirePersonnelCommandSchema("personnel-allocation-command"), handle(async (req, res) =>
      res.json(await allocationChange(req.company.id, getActiveUserId(req)!, allocation.parse(req.body), preview))));
  for (const preview of [true, false]) r.patch(`/partner/dispatch/personnel-allocations/:id${preview ? "/preview" : ""}`, requireCompanyPermission("fleet:manage"), requirePersonnelCommandSchema("personnel-allocation-command"), handle(async (req, res) => {
    const body = z.object({ removed: z.boolean(), reason: z.string().trim().min(1).max(1000) }).parse(req.body);
    res.json(await allocationChange(req.company.id, getActiveUserId(req)!, { id: req.params.id, ...body }, preview));
  }));
  r.patch("/partner/dispatch/crew-availability/:id", requireCompanyPermission("availability:manage"), requirePersonnelCommandSchema("personnel-window-command"), handle(async (req, res) => {
    const body = z.object({ startsAt: date.optional(), endsAt: date.optional(), label: z.string().max(200).nullable().optional(),
      isAvailable: z.boolean().optional(), removed: z.boolean().optional() }).parse(req.body);
    res.json(await changePersonnelWindow(req.company.id, getActiveUserId(req)!, req.params.id, body));
  }));
  r.get("/admin/dispatch/personnel", ...admin, requireFleetReadSchema("personnel"), handle(async (req, res) => {
    const company = z.string().min(1).parse(req.query.companyId);
    res.json((await db.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, company))).map(safePerson));
  }));
  r.post("/admin/dispatch/personnel/preview", ...admin, handle(async (req, res) => {
    const input = roster.parse(req.body);
    res.json(await db.transaction(async tx => {
      const { lockCompany } = await import("./services/vehicleAvailability");
      await lockCompany(tx, input.moverProfileId);
      const quote = input.quoteId ? await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) }) : undefined;
      if (input.quoteId && !quote) throw new PersonnelError("Quote not found", 404);
      return validateRoster(tx, { ...input, requiredCount: Math.max(input.requiredCount || 0, quote?.requiredCrewCount || 0) });
    }));
  }));
  r.post("/admin/dispatch/assignments/:id/personnel", ...admin, handle(async (req, res) => {
    const body = z.object({ crewIds: z.array(z.string()), startsAt: date.optional(), endsAt: date.optional(),
      reason: z.string().trim().min(1).max(1000), expectedUpdatedAt: date }).parse(req.body);
    res.json(await replacePersonnel({ ...body, assignmentId: req.params.id, actorId: getActiveUserId(req)! }));
  }));
}

export function profileBody(body: any) {
  const { expectedCompanyId: _company, expectedUpdatedAt, reason = "Personnel profile edit", ...fields } = body;
  return { fields, expectedUpdatedAt: expectedUpdatedAt === undefined ? undefined : z.string().datetime().parse(expectedUpdatedAt),
    reason: z.string().trim().min(1).max(1000).parse(reason) };
}
