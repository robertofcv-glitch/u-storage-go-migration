export const STAFF_EMAIL_DOMAINS = ["u-storagelogistics.com", "u-storage.com.mx"] as const;
export const STAFF_RESERVED_ES = "Este espacio está reservado para el personal de U-Storage y U-Storage Go.";
export const STAFF_RESERVED_EN = "This space is reserved for U-Storage and U-Storage Go staff.";
export function isStaffEmail(email: string): boolean {
  const parts = email.trim().toLowerCase().split("@");
  return parts.length === 2 && parts[0].length > 0 &&
    !/\s/.test(parts[0]) && STAFF_EMAIL_DOMAINS.includes(parts[1] as typeof STAFF_EMAIL_DOMAINS[number]);
}
export type StaffApplication = {
  id: string; email: string; fullName: string; phone?: string | null;
  company?: string | null; justification?: string | null;
  status: "pending" | "approved" | "denied" | "superseded"; createdAt: string;
  reviewNotes?: string | null;
};
export type StaffApplicationStatus = {
  eligible: boolean; email: string; credentialReady: boolean; alreadyStaff: boolean;
  application: StaffApplication | null; reservedMessage: string;
};
export type StaffReviewAccess = {
  canReview: boolean; roles: Array<{ slug: string; name: string }>;
};
