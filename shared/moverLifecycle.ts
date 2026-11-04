export const MOVER_LIFECYCLES = ["applied", "under_review", "active", "deactivated"] as const;
export type MoverLifecycle = typeof MOVER_LIFECYCLES[number];
export const MOVER_ACTIONS = ["start_review", "request_changes", "activate", "deactivate", "reactivate", "reject", "withdraw", "suspend"] as const;
export type MoverAction = typeof MOVER_ACTIONS[number];
/** Compatibility projection only: no historical rows are rewritten on read. */
export function moverLifecycle(status: string | null | undefined): MoverLifecycle | "unknown" {
  switch (status) {
    case "pending": case "applied": return "applied";
    case "documents_review": case "approved": case "under_review": return "under_review";
    case "active": return "active";
    case "suspended": case "inactive": case "deactivated": return "deactivated";
    default: return "unknown";
  }
}
export const lifecycleLabels = {
  applied: { es: "Solicitud recibida", en: "Applied" },
  under_review: { es: "En revisión", en: "Under review" },
  active: { es: "Activo", en: "Active" },
  deactivated: { es: "Desactivado", en: "Deactivated" },
  unknown: { es: "Estado por verificar", en: "State needs review" },
};
export const lifecycleProjection: Record<MoverLifecycle, string> = {
  applied: "pending", under_review: "documents_review", active: "active", deactivated: "inactive",
};
const transitions: Record<MoverAction, { from: readonly MoverLifecycle[]; to: MoverLifecycle }> = {
  start_review: { from: ["applied"], to: "under_review" },
  request_changes: { from: ["under_review"], to: "applied" },
  activate: { from: ["under_review"], to: "active" },
  deactivate: { from: ["active"], to: "deactivated" },
  reactivate: { from: ["deactivated"], to: "active" },
  reject: { from: ["applied", "under_review"], to: "deactivated" },
  withdraw: { from: ["applied", "under_review"], to: "deactivated" },
  suspend: { from: ["active"], to: "deactivated" },
};
export function nextMoverLifecycle(status: string | null, action: MoverAction): MoverLifecycle {
  const current = moverLifecycle(status);
  const rule = transitions[action];
  if (!rule || !rule.from.includes(current as MoverLifecycle)) throw new Error("Invalid lifecycle transition");
  return rule.to;
}
export type ReadinessState = "ready" | "blocked" | "unknown" | "unavailable" | "excepted";
export type ReadinessDimension = { state: ReadinessState; reasons: string[]; evidenceState?: ReadinessState };
const dimension = (value: boolean | null | undefined, reason: string): ReadinessDimension =>
  ({ state: value === undefined ? "unavailable" : value === null ? "unknown" : value ? "ready" : "blocked",
    reasons: value === true ? [] : [reason] });
/** Pure evaluator. No inferred free capacity, approvals, waivers or job fit. */
export function evaluateMoverReadiness(input: {
  status: string | null; companyActive: boolean | null;
  profileComplete: boolean | null | undefined;
  documentsCompliant: boolean | null | undefined;
  participation: boolean | null | undefined;
  technicalReady: boolean | null | undefined;
  jobFit: boolean | null | undefined;
  administrativeException?: boolean;
}) {
  const lifecycle = moverLifecycle(input.status);
  const dimensions = {
    companyApproval: dimension(lifecycle === "unknown" || input.companyActive === null ? null : lifecycle === "active" && input.companyActive, "company_not_approved"),
    profileCompletion: dimension(input.profileComplete, "profile_incomplete"),
    documentCompliance: dimension(input.documentsCompliant, "documents_not_compliant"),
    methodParticipation: dimension(input.participation, "method_not_enabled"),
    technicalReadiness: dimension(input.technicalReady, "resources_not_ready"),
    jobFit: dimension(input.jobFit, "job_fit_not_verified"),
  };
  if (input.administrativeException && lifecycle === "active" && input.companyActive === true) {
    // Display the company-level exception without replacing raw evidence or
    // claiming job-specific dispatchability.
    for (const key of ["profileCompletion", "documentCompliance"] as const) {
      if (dimensions[key].state !== "ready") dimensions[key] = {
        state: "excepted", evidenceState: dimensions[key].state,
        reasons: ["administrative_activation_exception", ...dimensions[key].reasons],
      };
    }
  }
  return { lifecycle, label: lifecycleLabels[lifecycle], dimensions,
    dispatchable: Object.values(dimensions).every(value => value.state === "ready"),
    reasons: Object.values(dimensions).flatMap(value => value.reasons) };
}
