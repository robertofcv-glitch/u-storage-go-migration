import { and, eq, gt, inArray, lt, ne } from "drizzle-orm";
import { db } from "../db";
import { companies, moverProfiles, partnerParticipation, partnerCrews, personnelAllocations,
  crewAssignmentReservations, quotes, quoteServices, truckTypes } from "@shared/schema";
import { moverLifecycle } from "@shared/moverLifecycle";
import { companyOperationalAccess } from "@shared/companyOperationalAccess";
import { participationView } from "@shared/partnerParticipation";
import { capacityDimension as dim, combineCapacity, type CapacityAssessment, type CapacityDimension,
  type CapacityCombination } from "@shared/partnerCapacity";
import { resolveRoster } from "@shared/personnel";
import { serviceDayProblem } from "@shared/reviewPreparation";
import { formatDateOnly } from "@shared/timezone";
import { coversInterval, checkedRange, effectiveAvailability, AvailabilityError } from "./vehicleAvailability";
import { effectivePersonnel, safePerson } from "./personnel";
import { onboardingProjection } from "./moverOnboarding";
import { partnerParticipationSchemaReady } from "./partnerParticipation";
import { configuredAppointmentCity } from "./cityAppointments";
import { bufferedInterval, resourceBuffers } from "@shared/resourceScheduling";
import { bestSizeFit, describeSizeFit, evaluateGroupSizeFit, type ItemRequirement, type SizeFit, type TruckDimensionRow } from "@shared/vehicleFit";
import { quoteSizeRequirements } from "./quoteSizeRequirements";

export type PartnerCapacityInput = { companyId: string; from: Date; to: Date; quoteId?: string; method?: "directAllocation" | "bidding";
  vehicleIds?: string[]; crewIds?: string[]; excludeAssignmentId?: string; vehicleOnly?: boolean };
const ready = () => dim("ready");
/** Read-only, uncached evidence, never a hold, assignment or persisted winner.
 * All schedule resolution remains in the existing vehicle/personnel resolvers.
 * A bounded selected group supplements single vehicles; no exponential planner.
 */
export async function assessPartnerCapacity(input: PartnerCapacityInput, executor?: any): Promise<CapacityAssessment> {
  // Sourcing precedes explicit staffing in every method. Habitual/planning
  // records remain suggestions; final allocation checks actual functions.
  input = { ...input, vehicleOnly: input.vehicleOnly ?? true };
  checkedRange(input.from, input.to);
  if (+input.to - +input.from > 7 * 86400000) throw new AvailabilityError("Maximum assessment window is seven days");
  if (executor) return assessSnapshot(executor, input);
  return db.transaction(tx => assessSnapshot(tx, input), { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function assessSnapshot(tx: any, input: PartnerCapacityInput): Promise<CapacityAssessment> {
  const p = await tx.query.moverProfiles.findFirst({ where: eq(moverProfiles.id, input.companyId) });
  if (!p) throw new AvailabilityError("Mover not found", 404);
  const timezone = p.operatingTimezone || "America/Mexico_City";
  const buffers = resourceBuffers(p);
  const buffersKnown = !!buffers;
  const { startsAt: from, endsAt: to } = bufferedInterval({ startsAt: input.from, endsAt: input.to }, buffers);
  const result: CapacityAssessment = {
    checkedAt: new Date().toISOString(), preliminary: true, holdsResources: false, companyId: p.id, timezone,
    ...(input.quoteId ? { quoteId: input.quoteId } : {}),
    window: { startsAt: input.from.toISOString(), endsAt: input.to.toISOString(),
      occupiedStartsAt: from.toISOString(), occupiedEndsAt: to.toISOString() },
    companyApproval: dim("unknown", "company_not_verified"),
    methodEligibility: { directAllocation: dim("unavailable", "participation_unavailable"), bidding: dim("unavailable", "participation_unavailable") },
    genericCapacity: dim("unavailable", "calendar_unavailable"),
    quoteSuitability: dim("unknown", "quote_context_required"), vehicles: [], combinations: [], reasons: [],
  };
  const company = await tx.query.companies.findFirst({ where: eq(companies.moverProfileId, p.id) });
  const lifecycle = moverLifecycle(p.partnerStatus);
  const operational = companyOperationalAccess(p, !!company && company.isActive &&
    ["partner", "both"].includes(company.classification));
  result.companyApproval = lifecycle === "unknown" ? dim("unknown", "company_not_verified") :
    operational.allowed ? ready() : dim("blocked", operational.code === "PROFILE_COMPLETION_REQUIRED" ? "profile_completion_required" : "company_not_active");
  if (await partnerParticipationSchemaReady(tx)) {
    const settings = await tx.query.partnerParticipation.findFirst({ where: eq(partnerParticipation.moverProfileId, p.id) });
    const v = participationView(settings);
    for (const method of ["directAllocation", "bidding"] as const)
      result.methodEligibility[method] = !v.reviewed ? dim("unknown", "participation_not_reviewed") :
        v.enabled && v[method] ? ready() : dim("blocked", "method_not_enabled");
  }
  // Use savepoints so an optional missing subsystem cannot poison the snapshot.
  const attempt = async <T>(name: string, fn: (executor: any) => Promise<T>): Promise<T | null> => {
    try { return await tx.transaction(fn); }
    catch { result.reasons.push({ code: `${name}_unavailable` }); return null; }
  };
  const documentsNow = await attempt("documents", t => onboardingProjection(p.id, t));
  const documentsThen = await attempt("documents", t => onboardingProjection(p.id, t, false, new Date(+to - 1)));
  const docs = (scope: string, ids: string[] = []): CapacityDimension => {
    if (!documentsNow?.available || !documentsThen?.available) return dim("unavailable", "documents_unavailable");
    const requirements = [...documentsNow.requirements, ...documentsThen.requirements].filter((r: any) =>
      r.scope === scope && (scope === "company" || ids.includes(r.targetId)));
    const missing = requirements.filter((r: any) => !r.approved && !r.waived);
    if (missing.length && (!documentsNow.waiverAvailable || !documentsThen.waiverAvailable))
      return dim("unavailable", "waivers_unavailable");
    return missing.length ? { state: "blocked", reasons: missing.map((r: any) =>
      ({ code: r.state === "expired" ? "document_expired" : "document_required",
        resourceId: r.targetId, detail: `${r.nameEs} / ${r.nameEn}: ${r.state}` })) } : ready();
  };
  // This decision bypasses company requirements only. Vehicle/personnel docs
  // below continue to use the actual approval/expiry/waiver evidence.
  const companyDocs = operational.allowed && operational.exception
    ? dim("ready", "administrative_activation_exception") : docs("company");
  for (const method of ["directAllocation", "bidding"] as const)
    result.methodEligibility[method] = combineCapacity([result.companyApproval, result.methodEligibility[method], companyDocs]);
  const calendar = await attempt("calendar", t => effectiveAvailability(from, to, p.id, t, undefined, input.excludeAssignmentId));
  const personnel = await attempt("personnel", t => effectivePersonnel(t, p.id, from, to, input.excludeAssignmentId));
  if (!calendar || !personnel) {
    result.quoteSuitability = input.quoteId ? dim("unavailable", "resource_subsystem_unavailable") : result.quoteSuitability;
    return result;
  }
  const staffing = await attempt("staffing", async t => {
    const types = await t.select().from(truckTypes);
    const allocations = await t.select().from(personnelAllocations).where(eq(personnelAllocations.companyId, p.id));
    const people = await t.select().from(partnerCrews).where(eq(partnerCrews.moverProfileId, p.id));
    const personIds = people.map((r: any) => r.id);
    const reservations = personIds.length ? await t.select().from(crewAssignmentReservations).where(and(
      inArray(crewAssignmentReservations.crewId, personIds), inArray(crewAssignmentReservations.status, ["tentative", "confirmed"]),
      input.excludeAssignmentId ? ne(crewAssignmentReservations.assignmentId, input.excludeAssignmentId) : undefined,
      lt(crewAssignmentReservations.startsAt, new Date(+to + (buffers?.before || 0) * 60000)),
      gt(crewAssignmentReservations.endsAt, new Date(+from - (buffers?.after || 0) * 60000)))) : [];
    return { types, allocations, people, reservations };
  });
  if (!staffing) {
    result.genericCapacity = dim("unavailable", "staffing_unavailable");
    result.quoteSuitability = input.quoteId ? dim("unavailable", "staffing_unavailable") : result.quoteSuitability;
    return result;
  }
  const { types, allocations, people, reservations } = staffing;
  result.personnel = people.map(safePerson);
  const timeDimension = buffersKnown ? ready() : dim("unknown", "buffers_not_configured");
  // Vehicles inherit their truck type's dimensions; an unreviewed type is unconfirmed.
  const sizeTypes = new Map<string, TruckDimensionRow | null>();
  for (const row of calendar.vehicles) {
    const type = types.find((t: any) => t.id === row.vehicle.truckTypeId);
    sizeTypes.set(row.vehicle.id, type?.isActive && !row.vehicle.legacyCapacityNeedsReview ? type : null);
    const checks = [timeDimension, docs("vehicle", [row.vehicle.id])];
    if (!row.vehicle.isActive) checks.push(dim("blocked", "vehicle_inactive", undefined, row.vehicle.id));
    if (!row.vehicle.availabilityPattern && !row.windows.some((w: any) => w.isAvailable))
      checks.push(dim("unknown", "schedule_not_configured", undefined, row.vehicle.id));
    else if (!coversInterval(row.intervals, from, to)) {
      const buffered = coversInterval(row.intervals, input.from, input.to);
      checks.push(dim("blocked", row.reservations.length ? "vehicle_reserved" : buffered ? "buffer_conflict" : "time_not_available",
        undefined, row.vehicle.id));
    }
    if (!type?.isActive || row.vehicle.legacyCapacityNeedsReview) checks.push(dim("unknown", "canonical_capacity_required", undefined, row.vehicle.id));
    result.vehicles.push({ id: row.vehicle.id, name: row.vehicle.name,
      capacityKg: type?.capacityKg == null ? null : Number(type.capacityKg),
      capacityM3: type?.capacityM3 == null ? null : Number(type.capacityM3),
      ...combineCapacity(checks),
      intervals: row.intervals.map((i: any) => ({ startsAt: i.startsAt.toISOString(), endsAt: i.endsAt.toISOString() })),
      reservations: row.reservations.map((r: any) => ({ startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), status: r.status })) });
  }
  let quote: any;
  let quoteChecks: CapacityDimension[] = [];
  let sizeRequirements: ItemRequirement[] | null = null;
  if (input.quoteId) {
    quote = await tx.query.quotes.findFirst({ where: eq(quotes.id, input.quoteId) });
    if (!quote) throw new AvailabilityError("Quote not found", 404);
    const context = await attempt("quote_context", async t => {
      const draft = quote.finalReview?.preparationDraft;
      const origin = await configuredAppointmentCity(t, draft?.originCityId);
      const destination = await configuredAppointmentCity(t, draft?.destinationCityId);
      const requiredServices = await t.select().from(quoteServices).where(eq(quoteServices.quoteId, quote.id));
      return { origin, destination, requiredServices };
    });
    if (!context) quoteChecks.push(dim("unavailable", "quote_context_unavailable"));
    else {
      result.serviceTimezones = { origin: { city: context.origin.city, timezone: context.origin.timezone },
        destination: { city: context.destination.city, timezone: context.destination.timezone } };
      const areas = new Set((p.serviceAreas || []).map((s: string) => s.trim().toLowerCase()));
      const cities = [context.origin, context.destination];
      // Only exact configured cities, never address parsing, inferred polygons or new coverage.
      quoteChecks.push(!areas.size ? dim("unknown", "coverage_not_configured") :
        cities.every(c => areas.has(c.cityId.toLowerCase()) || areas.has(c.city.toLowerCase()))
          ? ready() : dim("blocked", "coverage_mismatch"));
      const problem = serviceDayProblem(quote, input.from, context.origin.timezone);
      if (problem) quoteChecks.push(dim("blocked", "customer_date_excluded", problem));
    }
    // Free-text capabilities have no canonical mapping to arbitrary catalog IDs.
    // Fail explicitly rather than pretending a missing mapping means no demand.
    const capabilityRequirements = [
      ...(quote.needsPacking ? ["packing"] : []), ...(quote.needsUnpacking ? ["unpacking"] : []),
      ...(quote.needsInsurance ? ["insurance"] : []), ...(quote.needsBox ? ["boxes"] : []),
      ...(context?.requiredServices.map((s: any) => s.serviceId) || []),
    ];
    const capabilities = new Set(p.serviceCapabilities || []);
    if (capabilityRequirements.some(c => !capabilities.has(c)))
      quoteChecks.push(dim(capabilities.size ? "blocked" : "unknown", "capability_not_verified", capabilityRequirements.join(", ")));
    const special = quote.finalReview?.details?.specialRequirements?.trim();
    if (!special || !/^(none|no (additional )?special requirements|ningun[oa]s?|sin requisitos especiales)[.!]?$/i.test(special))
      quoteChecks.push(dim("unknown", "special_requirements_review"));
    if ([quote.requiredVehicleWeightKg, quote.requiredVehicleVolumeM3, quote.requiredCrewCount]
      .some(v => v == null || !Number.isFinite(Number(v)) || Number(v) < 0))
      quoteChecks.push(dim("unknown", "quote_requirements_missing"));
    sizeRequirements = await attempt("size_requirements", t => quoteSizeRequirements(t, quote.id));
    if (sizeRequirements) {
      result.sizeRequirements = sizeRequirements.map(r => ({ label: r.label, ...r.dimensions, mustStayUpright: r.mustStayUpright, basis: r.basis }));
      if (sizeRequirements.length) for (const vehicle of result.vehicles)
        vehicle.sizeFit = evaluateGroupSizeFit(sizeRequirements, [sizeTypes.get(vehicle.id)]);
    }
  }
  const groups = result.vehicles.slice(0, 100).map(v => [v.id]);
  if (result.vehicles.length > 100) result.reasons.push({ code: "candidate_limit", detail: "First 100 vehicles; select an explicit group to inspect others" });
  if (input.vehicleIds?.length) groups.push(input.vehicleIds);
  const genericCombinations: CapacityDimension[] = [];
  for (const vehicleIds of groups) {
    let roster: CapacityCombination["roster"] = [];
    const checks: CapacityDimension[] = [timeDimension];
    const selected = vehicleIds.map(id => result.vehicles.find(v => v.id === id));
    if (selected.some(v => !v)) checks.push(dim("blocked", "vehicle_not_owned"));
    checks.push(...selected.filter((v): v is NonNullable<typeof v> => !!v));
    // Allocations identify who works the service, not their travel/turnaround
    // occupation. Match dispatch's roster semantics; availability below still
    // has to cover the complete buffer-expanded occupied interval.
    try { roster = resolveRoster(allocations, vehicleIds, input.from, input.to, input.crewIds); }
    catch (e) { if (!input.vehicleOnly) checks.push(dim("blocked", "staff_allocation_conflict", (e as Error).message)); }
    if (!roster.length && !input.vehicleOnly)
      checks.push(dim("blocked", "insufficient_staff"));
    let drivers = 0;
    for (const entry of input.vehicleOnly ? [] : roster) {
      const person = people.find((p: any) => p.id === entry.crewId);
      const effective = personnel.find((p: any) => p.crew.id === entry.crewId);
      if (!person || !person.isActive || person.identityKind !== "individual") {
        checks.push(dim("blocked", "staff_inactive_or_unreviewed", undefined, entry.crewId)); continue;
      }
      if (!effective || !coversInterval(effective.intervals, from, to))
        checks.push(dim("blocked", reservations.some((r: any) => r.crewId === person.id) ? "staff_reserved" : "staff_time_not_available", undefined, person.id));
      if (person.role === "driver") {
        if (!person.licenseClass || !person.licenseExpiresOn)
          checks.push(dim("unknown", "driver_license_missing", undefined, person.id));
        else if (person.licenseExpiresOn < formatDateOnly(new Date(+to - 1), { timezone }))
          checks.push(dim("blocked", "driver_license_expired", undefined, person.id));
        else drivers++;
      }
    }
    if (!input.vehicleOnly && drivers < vehicleIds.length) checks.push(dim("blocked", "drivers_required"));
    if (!input.vehicleOnly) checks.push(docs("personnel", roster.map(r => r.crewId)));
    // Existing document catalog calls personnel scope "crew".
    if (!input.vehicleOnly) checks.push(docs("crew", roster.map(r => r.crewId)));
    genericCombinations.push(combineCapacity(checks));
    if (quote) {
      checks.push(...quoteChecks);
      if (!input.vehicleOnly && roster.length < Number(quote.requiredCrewCount || 0)) checks.push(dim("blocked", "insufficient_staff"));
      if (selected.some(v => v?.capacityKg == null || v?.capacityM3 == null))
        checks.push(dim("unknown", "canonical_capacity_required"));
      else if (Number(quote.requiredVehicleWeightKg || 0) > selected.reduce((n, v) => n + (v?.capacityKg || 0), 0) ||
        Number(quote.requiredVehicleVolumeM3 || 0) > selected.reduce((n, v) => n + (v?.capacityM3 || 0), 0))
        checks.push(dim("blocked", "capacity_insufficient"));
      let sizeFit: SizeFit | undefined;
      if (!sizeRequirements) checks.push(dim("unknown", "size_requirements_unavailable"));
      else if (sizeRequirements.length) {
        sizeFit = evaluateGroupSizeFit(sizeRequirements, vehicleIds.map(id => sizeTypes.get(id)));
        // Unconfirmed truck dimensions are a warning, never a pass or a fail.
        if (sizeFit.state === "not_fit") checks.push(dim("blocked", "item_does_not_fit", describeSizeFit(sizeFit)));
        else if (sizeFit.state === "unknown") checks.push(dim("ready", "vehicle_dimensions_unconfirmed", sizeFit.unconfirmed.join(", ")));
      }
      result.combinations.push({ vehicleIds, roster, ...combineCapacity(checks), ...(sizeFit ? { sizeFit } : {}) });
      continue;
    }
    result.combinations.push({ vehicleIds, roster, ...combineCapacity(checks) });
  }
  // Generic supply is independent of company approval/method eligibility.
  const generic = genericCombinations.length ? genericCombinations : [dim("blocked", "no_vehicles")];
  result.genericCapacity = generic.some(v => v.state === "ready") ? ready() :
    result.vehicles.length > 100 ? dim("unknown", "candidate_limit") : combineCapacity(generic);
  if (quote) {
    const combinations = input.vehicleIds?.length ? result.combinations.slice(-1) : result.combinations;
    const fit = combinations.some(c => c.state === "ready") ? ready() : result.vehicles.length > 100 && !input.vehicleIds?.length ?
      dim("unknown", "candidate_limit") : combineCapacity(combinations.length ? combinations : [dim("blocked", "no_vehicles")]);
    result.quoteSuitability = combineCapacity([result.methodEligibility[input.method || "directAllocation"], fit]);
    const considered = (input.vehicleIds?.length ? combinations : result.combinations).flatMap(c => c.sizeFit ? [c.sizeFit] : []);
    const summary = bestSizeFit(considered);
    if (summary) result.sizeFit = summary;
  }
  const readyCombinations = result.combinations.filter(c => c.state === "ready");
  result.supplySummary = { vehiclesAssessed: result.vehicles.length,
    readyVehicles: result.vehicles.filter(v => v.state === "ready").length,
    readyCombinations: readyCombinations.length,
    resolvedPersonnel: Math.max(0, ...readyCombinations.map(c => c.roster.length)),
    requiredKg: quote?.requiredVehicleWeightKg == null ? null : Number(quote.requiredVehicleWeightKg),
    requiredM3: quote?.requiredVehicleVolumeM3 == null ? null : Number(quote.requiredVehicleVolumeM3),
    requiredPersonnel: quote?.requiredCrewCount == null ? null : Number(quote.requiredCrewCount) };
  return result;
}
