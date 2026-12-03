import { createHash } from "node:crypto";
import { OPERATIONS_REVIEW_SECTIONS, type PreparationWorkflow } from "@shared/servicePreparationWorkflow";
import type { ServiceWorkingDetails } from "@shared/serviceWorkingDetails";
import { preparationReviewFingerprint, preparationSectionReview } from "./servicePreparationReview";
import { ServiceOperationError } from "./serviceOperations";

export const preparationHash = (value: unknown): string => {
  const stable = (v: any): any => Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
    ? v instanceof Date ? v.toISOString() : Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
};
const supportedWorkflow = (flow: PreparationWorkflow) => flow.protocol === 2 && Number.isInteger(flow.cycle) &&
  flow.cycle >= 0 && !!flow.reviews && typeof flow.reviews === "object" && !Array.isArray(flow.reviews) &&
  Array.isArray(flow.history);
export function assertPreparationProtocol(working: ServiceWorkingDetails) {
  if (working.preparationWorkflow && !supportedWorkflow(working.preparationWorkflow))
    throw new ServiceOperationError("Unsupported service preparation protocol; reconciliation required", 409);
}
export function operationsEvidence(working: ServiceWorkingDetails, resources: any, service: any, quote: any) {
  return {
    contact: preparationHash([working.contact, quote.contactName, quote.contactEmail, quote.contactPhone]),
    route: preparationHash([working.route, quote.fromAddress, quote.toAddress, quote.fromPlaceId, quote.toPlaceId, quote.fromBranchId, quote.toBranchId]),
    inventory: preparationHash([working.inventory, quote.requiredVehicleWeightKg, quote.requiredVehicleVolumeM3, quote.requiredCrewCount, quote.quoteServices, quote.quoteAddOns]),
    appointment: preparationHash(working.appointment),
    allocation: preparationHash([service.assignmentId, working.allocation.method, resources]),
    handoff: preparationHash({ proposedTotal: working.price.proposedTotal, currency: working.price.currency }),
  };
}
export function workflowReadiness(working: ServiceWorkingDetails, fingerprints: ReturnType<typeof operationsEvidence>) {
  const flow = working.preparationWorkflow;
  const supported = !!flow && supportedWorkflow(flow);
  const submitted = supported && !!flow.submission && !flow.submission.invalidatedAt &&
    preparationSectionReview(working).completed && flow.submission.fingerprint === preparationReviewFingerprint(working);
  const missing = OPERATIONS_REVIEW_SECTIONS.filter(section => !supported ||
    flow.reviews[section]?.status !== "confirmed" || flow.reviews[section]?.fingerprint !== fingerprints[section]);
  const fingerprint = preparationHash(fingerprints);
  return { submitted, missing, fingerprint, fingerprints,
    approved: submitted && missing.length === 0 && !!flow?.approval && !flow.approval.invalidatedAt &&
      flow.approval.fingerprint === fingerprint };
}
export function recordPreparationHistory(flow: PreparationWorkflow, actor: { actorId: string; activeRole: string; at: string },
  action: string, data: unknown) {
  flow.history.push({ ...actor, action, cycle: flow.cycle, data: structuredClone(data) });
}

/** Current projection is replaceable, earlier evidence lives in append-only events/history. */
export function invalidateWorkingWorkflow(working: ServiceWorkingDetails, before: ServiceWorkingDetails, now: string) {
  const flow = working.preparationWorkflow;
  if (!flow) return;
  const changed = (["contact", "route", "inventory", "appointment", "allocation", "price"] as const).filter(section =>
    preparationHash(section === "allocation" ? working.allocation.method : section === "price"
      ? [working.price.proposedTotal, working.price.currency] : working[section]) !==
    preparationHash(section === "allocation" ? before.allocation.method : section === "price"
      ? [before.price.proposedTotal, before.price.currency] : before[section]));
  for (const section of changed) delete flow.reviews[section === "price" ? "handoff" : section];
  if (changed.length && flow.approval) flow.approval.invalidatedAt ||= now;
  // Operational appointment/allocation changes do not force customer/scope re-review.
  const cxChanged = changed.some(s => ["contact", "route", "inventory", "price"].includes(s));
  if (cxChanged && flow.submission) flow.submission.invalidatedAt ||= now;
  else if (changed.length && flow.submission && !flow.submission.invalidatedAt && working.preparationCompletion) {
    working.preparationCompletion.fingerprint = preparationReviewFingerprint(working);
    flow.submission.fingerprint = working.preparationCompletion.fingerprint;
  }
  return cxChanged;
}
