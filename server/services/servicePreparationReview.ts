import { createHash } from "node:crypto";
import { SERVICE_REVIEW_SECTIONS, serviceWorkingSchemas, type ServiceWorkingDetails } from "@shared/serviceWorkingDetails";

/** Parse into a fixed key order: JSONB key ordering cannot retire a valid review. */
export function preparationReviewFingerprint(working: ServiceWorkingDetails) {
  const sections = SERVICE_REVIEW_SECTIONS.map(section => {
    if (section === "price") return [section, {
      proposedTotal: working.price.proposedTotal, currency: working.price.currency,
    }];
    if (section === "allocation" && working.preparationWorkflow?.protocol === 2)
      return [section, { method: working.allocation.method }];
    // A read/fingerprint must tolerate unknown legacy schedule evidence. Strict
    // appointment parsing belongs to new saves; readiness still blocks departure.
    if (section === "appointment") return [section, {
      serviceStart: working.appointment.serviceStart, timezone: working.appointment.timezone,
      city: working.appointment.city, cityId: working.appointment.cityId,
    }];
    return [section, serviceWorkingSchemas[section].parse(working[section])];
  });
  const reviews = SERVICE_REVIEW_SECTIONS.map(section => {
    const review = working.reviews[section];
    return [section, review ? [review.actorId, review.activeRole, review.at] : null];
  });
  return createHash("sha256").update(JSON.stringify({ sections, reviews })).digest("hex");
}

export function preparationSectionReview(working: ServiceWorkingDetails) {
  const missingSections = SERVICE_REVIEW_SECTIONS.filter(section => !working.reviews[section]);
  const completion = working.preparationCompletion || null;
  const completed = missingSections.length === 0 && !!completion && !completion.invalidatedAt &&
    completion.fingerprint === preparationReviewFingerprint(working);
  return { missingSections, completion, completed };
}
