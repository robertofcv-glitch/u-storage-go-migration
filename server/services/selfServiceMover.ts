import { createAdminMover, MoverProvisioningError } from "./adminMoverCreation";
import type { moverProfiles } from "@shared/schema";

/** Only the authenticated adapter supplies owner identity and sanitized fields. */
export async function provisionSelfServiceMover(
  userId: string, requestId: unknown, profile: Partial<typeof moverProfiles.$inferInsert>,
) {
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(requestId))
    throw new MoverProvisioningError(400, "A valid creation request ID is required");
  const company = await createAdminMover(profile.companyName!, userId, userId, { requestId, profile });
  return { company, companyId: company.id };
}
