import { Router } from "express";
import { and, desc, eq, getTableColumns, getTableName, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { storage } from "./storage";
import { getCallerUserId, isAdminImpersonating, requireAdminPermission } from "./authMiddleware";
import { partnerVehicles, partnerCrews, truckTypes, users, personnelAllocations, personnelEvents, vehicleScheduleEvents, moverProfiles,
  assignmentCrews, assignmentVehicles, dispatchAssignments, documentTypes, partnerDocuments } from "@shared/schema";
import { personnelProfileSchema } from "@shared/personnel";
import { savePerson } from "./services/personnel";
import { updateVehicle, schedulePreview, saveSchedule } from "./services/vehicleAvailability";
import { schedulePatternSchema } from "@shared/vehicleAvailability";
import { assertFleetReadReady, assertPersonnelCommandReady } from "./fleetReadiness";
import { requirePartnerPersonnelSchema } from "./partnerTeamReadiness";
import { dispatchErrors } from "./dispatchRouter";

const vehicleFields = z.object({
  name: z.string().trim().min(1).max(160), make: z.string().trim().max(100).nullable().optional(),
  model: z.string().trim().max(100).nullable().optional(), registration: z.string().trim().max(80).nullable().optional(),
  truckTypeId: z.string().min(1), isActive: z.boolean().optional(),
});
const personFields = personnelProfileSchema.omit({ identityKind: true, weeklyHours: true });
const noImpersonation = (req: any, res: any, next: any) => {
  if (isAdminImpersonating(req) || req.session?.impersonatedUser || req.session?.originalAdminUser)
    return res.status(403).json({ message: "Return to your administrator session before changing resources / Regresa a tu sesión de administrador" });
  next();
};
const handle = (fn: (req: any, res: any) => Promise<unknown>) => (req: any, res: any) => {
  void fn(req, res).catch(error => dispatchErrors(res, error));
};
async function readable(tables: any[]) {
  const columns = await db.execute(sql`select table_name, column_name from information_schema.columns where table_schema='public'`);
  const present = new Set(columns.rows.map((row: any) => `${row.table_name}.${row.column_name}`));
  return tables.every(table => Object.values(getTableColumns(table)).every((column: any) => present.has(`${getTableName(table)}.${column.name}`)));
}

/** Mounted after the Operations company-module boundary; no memberships are mutated here. */
export function operationsResourcesRouter() {
  const r = Router({ mergeParams: true });
  r.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  r.get("/capabilities", handle(async (req, res) => {
    const grants = (req as any).platformAdminAccess?.effectivePermissions || [];
    const { hasPlatformManagement } = await import("@shared/platformAdmin");
    res.json({ canManage: !(isAdminImpersonating(req) || req.session?.impersonatedUser || req.session?.originalAdminUser)
      && hasPlatformManagement(grants, "action:companies:manage") });
  }));
  r.get("/personnel", handle(async (req, res) => {
    await assertFleetReadReady("personnel");
    const rows = await db.select({ person: partnerCrews, linkedAccount: {
      id: users.id, fullName: users.fullName, email: users.email,
    } }).from(partnerCrews).leftJoin(users, and(eq(users.id, partnerCrews.memberUserId),
      eq(users.id, partnerCrews.accountBindingId))).where(eq(partnerCrews.moverProfileId, req.params.id));
    res.json(rows.map(({ person, linkedAccount }) => ({
      ...person, linkedAccount, retiredIdentity: !!person.accountBindingId && !person.memberUserId,
    })));
  }));
  r.get("/:kind/:resourceId/context", handle(async (req, res) => {
    const kind = z.enum(["fleet", "personnel"]).parse(req.params.kind);
    const table = kind === "fleet" ? partnerVehicles : partnerCrews;
    await assertFleetReadReady(kind === "fleet" ? "fleet" : "personnel");
    const [resource] = await db.select({ id: table.id }).from(table).where(and(eq(table.id, req.params.resourceId), eq(table.moverProfileId, req.params.id)));
    if (!resource) return res.status(404).json({ message: "Resource not found" });
    const scope = kind === "fleet" ? "vehicle" : "personnel";
    let documents: any = { available: false, requirements: [], message: "Document setup unavailable / Configuración de documentos no disponible" };
    if (await readable([documentTypes, partnerDocuments])) {
      const types = await db.select().from(documentTypes).where(and(eq(documentTypes.scope, scope), eq(documentTypes.isActive, true), eq(documentTypes.isRequired, true)));
      const docs = await db.select({ typeId: partnerDocuments.documentTypeId, status: partnerDocuments.status, expiresOn: partnerDocuments.expiresOn })
        .from(partnerDocuments).where(and(eq(partnerDocuments.moverProfileId, req.params.id), eq(partnerDocuments.scope, scope),
          eq(kind === "fleet" ? partnerDocuments.vehicleId : partnerDocuments.crewId, resource.id), eq(partnerDocuments.isCurrent, true)));
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      documents = { available: true, requirements: types.filter(type => !type.archivedAt).map(type => {
        const doc = docs.find(doc => doc.typeId === type.id);
        return { id: type.id, nameEs: type.nameEs, nameEn: type.nameEn,
          status: !doc ? "missing" : doc.expiresOn && doc.expiresOn < today ? "expired" : doc.status };
      }) };
    }
    let history: any = { available: false, jobs: [], allocations: [], message: "Resource history setup unavailable / Historial no disponible" };
    const link = kind === "fleet" ? assignmentVehicles : assignmentCrews;
    if (await readable([link, dispatchAssignments, personnelAllocations])) {
      const resourceColumn = kind === "fleet" ? assignmentVehicles.vehicleId : assignmentCrews.crewId;
      const jobs = await db.select({ id: dispatchAssignments.id, status: dispatchAssignments.status,
        startsAt: dispatchAssignments.startsAt, endsAt: dispatchAssignments.endsAt }).from(link)
        .innerJoin(dispatchAssignments, eq(link.assignmentId, dispatchAssignments.id))
        .where(and(eq(resourceColumn, resource.id), eq(dispatchAssignments.moverProfileId, req.params.id))).orderBy(desc(dispatchAssignments.startsAt));
      const allocations = await db.select().from(personnelAllocations).where(and(eq(personnelAllocations.companyId, req.params.id),
        eq(kind === "fleet" ? personnelAllocations.vehicleId : personnelAllocations.crewId, resource.id)));
      history = { available: true, jobs, allocations: allocations.map(({ actorId: _actor, reason: _reason, ...row }) => row) };
    }
    res.json({ documents, history });
  }));
  const write = [noImpersonation, requireAdminPermission("canManageMovers")];
  r.post("/fleet/:resourceId/schedule/preview", ...write, handle(async (req, res) => {
    const input = z.object({ expectedCompanyId: z.string(), pattern: schedulePatternSchema,
      from: z.coerce.date(), to: z.coerce.date() }).strict().parse(req.body);
    if (input.expectedCompanyId !== req.params.id) return res.status(409).json({ message: "Company changed. Reopen this editor" });
    await assertFleetReadReady("availability");
    res.json(await schedulePreview(req.params.resourceId, req.params.id, input.pattern, input.from, input.to));
  }));
  r.put("/fleet/:resourceId/schedule", ...write, handle(async (req, res) => {
    const input = z.object({ expectedCompanyId: z.string(), pattern: schedulePatternSchema,
      expectedRevision: z.number().int().nonnegative(), confirmed: z.literal(true) }).strict().parse(req.body);
    if (input.expectedCompanyId !== req.params.id) return res.status(409).json({ message: "Company changed. Reopen this editor" });
    await assertFleetReadReady("availability");
    res.json(await saveSchedule(req.params.resourceId, req.params.id, input.pattern, input.expectedRevision, getCallerUserId(req)!));
  }));
  for (const kind of ["fleet", "personnel"] as const) {
    for (const editing of [false, true]) {
      const middleware = kind === "personnel" ? [...write, requirePartnerPersonnelSchema] : write;
      r[editing ? "patch" : "post"](`/${kind}${editing ? "/:resourceId" : ""}`, ...middleware, handle(async (req, res) => {
        const { expectedCompanyId, expectedUpdatedAt, ...fields } = req.body;
        if (expectedCompanyId !== req.params.id) return res.status(409).json({ message: "Company changed. Reopen this editor / La empresa cambió" });
        const version = editing ? z.string().datetime().parse(expectedUpdatedAt) : undefined;
        await assertFleetReadReady(kind === "fleet" ? "fleet" : "personnel");
        const [company] = await db.select({ id: moverProfiles.id }).from(moverProfiles).where(eq(moverProfiles.id, req.params.id));
        if (!company) return res.status(404).json({ message: "Mover not found" });
        if (!await readable(kind === "fleet" ? [vehicleScheduleEvents] : [personnelEvents]))
          return res.status(503).json({ code: "RESOURCE_WRITE_SETUP_UNAVAILABLE", message: "Resource history setup requires technical verification / El historial requiere verificación técnica" });
        if (kind === "personnel") {
          await assertPersonnelCommandReady("personnel-command");
          const data = (editing ? personFields.partial() : personFields).strict().parse(fields);
          if (editing && !Object.keys(data).length) return res.status(400).json({ message: "No changes" });
          const row = await savePerson(req.params.id, getCallerUserId(req)!, editing ? req.params.resourceId : undefined,
            editing ? data : { ...data, identityKind: "individual" }, "Operations resource profile", version, true);
          return res.status(editing ? 200 : 201).json(row);
        }
        const data = (editing ? vehicleFields.partial() : vehicleFields).strict().parse(fields);
        if (editing) return res.json(await updateVehicle(req.params.resourceId, req.params.id, data, version));
        const type = await db.query.truckTypes.findFirst({ where: and(eq(truckTypes.id, data.truckTypeId!), eq(truckTypes.isActive, true)) });
        if (!type) return res.status(400).json({ message: "An active official truck type is required" });
        const [row] = await db.insert(partnerVehicles).values({ ...data, name: data.name!, moverProfileId: req.params.id, legacyCapacityNeedsReview: false }).returning();
        res.status(201).json(row);
      }));
    }
  }
  return r;
}
