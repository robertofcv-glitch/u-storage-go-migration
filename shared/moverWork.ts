/** Each row has one true source identity. Counts are stages, never a sum of
 * invitations, commitments and services presented as confirmed jobs. */
export const MOVER_WORK_GROUPS = ["bidding", "direct", "upcoming", "in_progress", "history"] as const;
export type MoverWorkGroup = typeof MOVER_WORK_GROUPS[number];
export type MoverWorkItem = {
  id: string;
  kind: "invitation" | "bid" | "commitment" | "assignment" | "service";
  group: MoverWorkGroup;
  quoteId: string;
  folio: string;
  status: string;
  method: string | null;
  invitationId?: string;
  bidId?: string | null;
  commitmentId?: string;
  assignmentId?: string | null;
  serviceId?: string | null;
  selected: boolean;
  sourcingAccepted: boolean;
  paidBooking: boolean;
  assignmentStatus: string | null;
  issue: string | null;
  resolution: "respond_bid" | "respond_proposal" | "respond_assignment" | "commercial_review" | "operations_review" | "service_detail" | "read_only";
  href: string;
};
export type MoverWork = {
  companyId: string;
  counts: Record<MoverWorkGroup, number>;
  facts: { invitations: number; selectedCommitments: number; acceptedCommitments: number; paidBookings: number; acceptedAssignments: number };
  items: MoverWorkItem[];
  eligibility: { directAllocation: boolean; bidding: boolean; issues: string[] };
  impact: MoverWorkItem[];
};
