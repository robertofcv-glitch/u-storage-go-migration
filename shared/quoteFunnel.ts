export const FUNNEL_STAGES = ["submitted_new", "under_review", "sent", "confirmed", "completed", "cancelled", "lost"] as const;
export type FunnelStage = typeof FUNNEL_STAGES[number];
export interface FunnelFilters {
  from?: string;
  to?: string;
  owner?: string;
  attribution?: "creator" | "current" | "send" | "confirmation";
  source?: string;
}
export interface QuoteFunnelReport {
  salesResults?: import("./commercialOutcome").CommercialOutcomeReport;
  asOf: string;
  submitted: number;
  /** Current Cerrada–Programada + Cerrada–Realizada; not verified-paid milestones. */
  commercialConversions?: number;
  historical: number;
  draftsExcluded: number;
  unknownConfirmation: number;
  stages: Array<{ stage: FunnelStage; reached: number; current: number; conversion: number | null; completedHours: number; liveHours: number; intervals: number }>;
  times: Array<{ metric: string; medianHours: number | null; known: number; unknown: number }>;
  revenue: Array<{ currency: string; offered: string; collected: string; refunded: string; netRetained: string; refundPending: string }>;
  owners: Array<{ id: string; name: string; created: number; assigned: number; sent: number; confirmed: number; followUp: number }>;
  sources: string[];
  ownerOptions: Array<{ id: string; name: string }>;
  closures: Array<{ stage: string; reason: string; count: number }>;
  opportunities: Array<{ id: string; number: string; stage: string; administrativePlacement?: boolean; classificationFallback?: boolean; source: string; creator: string | null; current: string | null; send: string | null; confirmation: string | null; deadline: string | null; deadlineState: string; refundStatus: string | null }>;
  disclosures: string[];
}
