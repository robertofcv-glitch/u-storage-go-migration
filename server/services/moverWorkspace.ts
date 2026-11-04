import { eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { db, getAccountDatabase } from "../db";
import { activityLogs, companies, moverProfiles, users } from "@shared/schema";
import { isValidTimezone } from "@shared/timezone";
import { companyProfileSetup } from "@shared/companyProfileSetup";

const nullableText = z.string().max(10000).nullable();
const list = z.array(z.string().max(200)).max(200).nullable();
const count = z.number().int().min(0).max(10000).nullable();
/** Explicit profile completion is separate from lifecycle/document approval. */
export const moverWorkspaceProfileInput = z.object({
  companyName: z.string().trim().min(1).max(200).optional(),
  onboardingComplete: z.literal(true).optional(),
  businessEmail: nullableText.optional(), contactPhone: nullableText.optional(),
  contactWhatsApp: nullableText.optional(), website: nullableText.optional(),
  description: nullableText.optional(), taxId: nullableText.optional(),
  insuranceInfo: nullableText.optional(), operatingHours: nullableText.optional(),
  serviceAreas: list.optional(), moveTypes: list.optional(), vehicleTypes: list.optional(),
  serviceCapabilities: z.array(z.string().max(100)).max(200).optional(),
  fleetSize: count.optional(), crewSize: count.optional(), yearsInBusiness: count.optional(),
  operatingTimezone: z.string().refine(isValidTimezone, "Invalid operating timezone").optional(),
  travelBufferMinutes: z.number().int().min(0).max(1440).optional(),
  turnaroundBufferMinutes: z.number().int().min(0).max(1440).optional(),
}).strict().refine(value => Object.keys(value).length > 0, "No profile changes");

export class MoverWorkspaceError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

async function profileProjection(executor: any = db) {
  const result = await executor.execute(sql`SELECT column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name='mover_profiles'`);
  const present = new Set(result.rows.map((row: any) => row.column_name));
  const columns = getTableColumns(moverProfiles);
  const unavailableFields = Object.entries(columns).filter(([, column]) => !present.has(column.name)).map(([key]) => key);
  const selection = Object.fromEntries(Object.entries(columns).map(([key, column]) =>
    [key, present.has(column.name) ? column : sql`NULL`]));
  return { selection, unavailableFields };
}

export async function readMoverWorkspaceProfile(id: string) {
  const projection = await profileProjection();
  const [row] = await db.select({ profile: projection.selection, companyId: companies.id,
    ownerId: companies.ownerUserId }).from(moverProfiles)
    .leftJoin(companies, eq(companies.moverProfileId, moverProfiles.id))
    .where(eq(moverProfiles.id, id));
  if (!row) throw new MoverWorkspaceError("Mover not found", 404);
  // Generalized ownership is authoritative; a legacy profile owner is used only
  // when no generalized company exists, not when its owner is intentionally null.
  const profile = row.profile as typeof moverProfiles.$inferSelect;
  const ownerId = row.companyId ? row.ownerId : profile.userId;
  const [owner] = ownerId ? await db.select({ id: users.id, fullName: users.fullName,
    email: users.email }).from(users).where(eq(users.id, ownerId)) : [];
  return { profile, companyId: row.companyId, owner: owner ?? null, unavailableFields: projection.unavailableFields };
}

export async function updateMoverWorkspaceProfile(id: string, actorId: string, raw: unknown) {
  const input = moverWorkspaceProfileInput.parse(raw);
  await getAccountDatabase().transaction(async tx => {
    const projection = await profileProjection(tx);
    if (Object.keys(input).some(key => projection.unavailableFields.includes(key)))
      throw new MoverWorkspaceError("These optional profile fields are unavailable in this environment", 409);
    // Same order as the existing company editor. Do not rewrite ownership or
    // classification while synchronizing the two existing name projections.
    const [company] = await tx.select({ id: companies.id }).from(companies)
      .where(eq(companies.moverProfileId, id)).for("update");
    const [profile] = await tx.select({ id: moverProfiles.id, companyName: moverProfiles.companyName }).from(moverProfiles)
      .where(eq(moverProfiles.id, id)).for("update");
    if (!profile) throw new MoverWorkspaceError("Mover not found", 404);
    if (input.onboardingComplete && !companyProfileSetup({ ...profile, ...input }).complete)
      throw new MoverWorkspaceError("Review a valid company name before completing the profile", 400);
    const updatedAt = new Date();
    await tx.update(moverProfiles).set({ ...input, updatedAt }).where(eq(moverProfiles.id, id));
    if (company && input.companyName !== undefined)
      await tx.update(companies).set({ name: input.companyName, updatedAt }).where(eq(companies.id, company.id));
    await tx.insert(activityLogs).values({ userId: actorId, action: "company.profile_updated",
      entityType: "partner_company", entityId: id, companyId: company?.id ?? id,
      details: { fields: Object.keys(input) } });
  });
  return readMoverWorkspaceProfile(id);
}
