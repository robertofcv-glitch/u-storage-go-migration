/** Display-only contract. Never return raw audit payloads or account records. */
export type TimelineText = { es: string; en: string };
export type TimelineActor = {
  kind: "staff" | "customer" | "partner" | "system" | "user" | "unknown";
  name: string | null;
  availability: "resolved" | "recorded" | "unavailable" | "unknown";
};
export type TimelineEvent = {
  dossierItem?: { source: string; sourceId: string };
  id: string;
  occurredAt: string;
  actor: TimelineActor;
  title: TimelineText;
  details: TimelineText[];
  category: "activity" | "commercial" | "legacy" | "operational";
  sources: string[];
};
export type OpportunityTimeline = {
  events: TimelineEvent[];
  sources: Record<"activity" | "history" | "audit" | "platform" | "actors", "ok" | "unavailable"> & { service?: "ok" | "unavailable" };
};
