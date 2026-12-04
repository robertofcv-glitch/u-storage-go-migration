import { PLATFORM_CAPABILITIES as C, canReadServices, hasPlatformPermission } from "./platformAdmin";

/** Visible journey only, not a replacement for persisted legacy stage keys.
 * Grouping never authorizes physical or commercial completion. */
export const SERVICE_LIFECYCLE = [
  { key: "confirmed", es: "Confirmado", en: "Confirmed", owner: "commercial" },
  { key: "preparing", es: "Preparación Experiencia del Cliente", en: "Customer Experience preparation", owner: "cx" },
  { key: "operations_preparing", es: "Preparación Operaciones", en: "Operations preparation", owner: "operations" },
  { key: "ready_for_service", es: "Lista para servicio", en: "Ready for service", owner: "operations" },
  { key: "en_route", es: "En camino", en: "En route", owner: "operations" },
  { key: "in_progress", es: "En curso", en: "In progress", owner: "operations" },
  { key: "service_performed", es: "Servicio realizado", en: "Service performed", owner: "operations" },
  { key: "cancelled", es: "Cancelado", en: "Cancelled", owner: "finance" },
] as const;
export type ServiceLifecycleStage = typeof SERVICE_LIFECYCLE[number]["key"];
/** Retired filter keys are navigation compatibility only, never destinations. */
export function retiredServiceFilter(value: string | null | undefined): boolean {
  return ["on_hold", "exception", "unknown", "unclassified", "historical"].includes(value || "");
}
/** Normalize bookmarked filters without treating unknown stages as confirmed. */
export function serviceVisibleFilter(value: string | null | undefined): string {
  const raw = value || "all";
  if (retiredServiceFilter(raw)) return "all";
  return ["closed", "finished", "completed", "post_service"].includes(raw) ? "service_performed" : raw;
}
export const SERVICE_TIMING_CONTRACT = { preparationDays: 7, amberHours: 48, redHours: 24 } as const;

export const SERVICE_CHECKLIST_PERMISSIONS: Record<string, string> = {
  contact: C.SERVICE_CX_PREPARE, addresses: C.SERVICE_CX_PREPARE,
  scope: C.SERVICE_CX_PREPARE, access: C.SERVICE_CX_PREPARE,
  date: C.SERVICE_CX_PREPARE, notes_evidence: C.SERVICE_CX_PREPARE,
  fleet: C.SERVICE_OPERATIONS_PREPARE, crew: C.SERVICE_OPERATIONS_PREPARE,
  pricing_payment: "module:payments",
};
export function canEditServiceChecklist(permissions: string[], key: string): boolean {
  const permission = SERVICE_CHECKLIST_PERMISSIONS[key];
  return !!permission && hasPlatformPermission(permissions, permission);
}

/** Only these interim commands have implemented guards. No unknown-stage
 * normalization, checklist completion or superadmin override can enable others. */
export function serviceTransitionBlock(from: string, to: string): string | null {
  if (to === "cancelled") return "Use the financially governed quote cancellation workflow";
  if (["finished", "completed", "post_service", "service_performed", "closed", "cancelled"].includes(from))
    return "Historical or terminal work cannot be reopened by stage controls";
  if (["on_hold", "exception", "hold"].includes(to)) return "On hold is retired; new entries are disabled";
  if (to === "confirmed" && ["on_hold", "exception"].includes(from)) return null;
  return "Use dual readiness and guarded execution commands; administrative closure remains disabled";
}

export type ServiceCommandContract = {
  serviceId: string;
  expectedVersion: number;
  command: "begin_preparation" | "complete_preparation" | "review_operations" | "note_operations" | "return_to_cx" | "complete_operations" |
    "approve_operations" | "approve_cx" | "depart" | "start" | "perform" | "close" | "resume";
  note?: string;
  evidenceReference?: string;
};

/** Read projection never writes or infers team approvals / CX closure. Unknown
 * records remain explicitly unclassified rather than looking confirmed. */
export function serviceLifecycleForRecord(record: { stage?: string | null; finishedAt?: unknown; completedAt?: unknown }) {
  const raw = record.stage || "";
  const mapping: Record<string, ServiceLifecycleStage> = {
    confirmed: "confirmed", planning: "confirmed", awaiting_collection: "confirmed",
    scheduled: "preparing", team_assigned: "preparing", pre_service: "preparing", ready: "preparing",
    preparing: "preparing", operations_preparing: "operations_preparing", ready_for_service: "ready_for_service", service_performed: "service_performed", closed: "service_performed",
    en_route: "en_route", in_progress: "in_progress",
    finished: "service_performed", completed: "service_performed", post_service: "service_performed",
    cancelled: "cancelled",
  };
  const stage = Object.hasOwn(mapping, raw) ? mapping[raw] : null;
  return {
    contractVersion: 3, rawStage: raw, stage,
    retiredPaused: ["on_hold", "exception"].includes(raw),
    operationsApproval: null, cxApproval: null, cxClosure: null,
    physicalCompletionEvidence: record.finishedAt || record.completedAt || null,
    historicalTerminal: ["finished", "completed", "post_service"].includes(raw),
    compatibility: !stage ? "compatibility_only" : ["scheduled", "team_assigned", "finished", "completed", "pre_service", "ready", "post_service", "closed"].includes(raw) ? "legacy_evidence_only" : "unreviewed",
  };
}

/** Used by real router middleware and focused API boundary tests. */
export function canAccessServiceRequest(permissions: string[], method: string, path: string): boolean {
  if (method === "POST" && path.endsWith("/actual-trucks"))
    return [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE, C.SERVICE_OPERATIONS_EXECUTE]
      .some(p => hasPlatformPermission(permissions, p));
  if (method === "GET") return canReadServices(permissions);
  if (/\/inventory\/(chat|estimate)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_PREPARE) || hasPlatformPermission(permissions, C.SERVICE_CX_PREPARE);
  if (/\/commands\/(begin_preparation|save_details|review_section|complete_preparation|edit_operations|edit_cx)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_PREPARE) || hasPlatformPermission(permissions, C.SERVICE_CX_PREPARE);
  if (/\/commands\/(edit_operations|approve_operations)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_PREPARE);
  if (/\/commands\/(review_operations|note_operations|return_to_cx|complete_operations)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_PREPARE);
  if (/\/commands\/(edit_cx|approve_cx)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_CX_PREPARE);
  if (/\/commands\/(depart|start|perform)$/.test(path))
    return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_EXECUTE);
  if (path.includes("/checklist/")) return canEditServiceChecklist(permissions, decodeURIComponent(path.split("/checklist/")[1] || ""));
  if (path.endsWith("/transition")) return hasPlatformPermission(permissions, C.SERVICE_OPERATIONS_EXECUTE);
  if (/\/(bank-transfer|hosted-link|collection|collections)(\/|$)/.test(path) || path.endsWith("/expire"))
    return hasPlatformPermission(permissions, "module:payments");
  if (/\/(offer|offers|decision)(\/|$)/.test(path) || path.includes("/handoff/"))
    return hasPlatformPermission(permissions, "module:quotes");
  return false;
}
