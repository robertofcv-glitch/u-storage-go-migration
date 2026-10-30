import { eq } from "drizzle-orm";
import { db } from "../db";
import { checkServiceCoverage, CoverageError } from "./serviceCoverage";
import { storageTransfer, transferOriginMeasurements } from "@shared/storageTransfer";
import { positiveStorageMeasurement } from "@shared/existingStorageAssessment";
import type { CoverageCode } from "@shared/serviceCoverage";
import {
  ustorageBranches,
  ustorageSettings,
  type Quote,
  type UstorageBranch,
} from "@shared/schema";

export type StorageDirection = "into_storage" | "out_of_storage";
export type ServiceMode = "branch_connected" | "general_point_to_point";

export interface QuoteEndpointSelection {
  fromBranchId?: string | null;
  toBranchId?: string | null;
}

export type QuoteEligibilityInput = Partial<Quote> & QuoteEndpointSelection;

export type EligibilityErrorCode = CoverageCode
  | "INVALID_REQUEST"
  | "INVALID_ENDPOINT_COMBINATION"
  | "GENERAL_MOVES_DISABLED"
  | "BRANCH_MOVES_DISABLED"
  | "BRANCH_NOT_FOUND"
  | "BRANCH_UNAVAILABLE"
  | "BRANCH_DATA_INCOMPLETE"
  | "DIRECTION_DISABLED"
  | "CONTEXT_LOCKED"
  | "ELIGIBILITY_UNAVAILABLE";

const STATUS_BY_CODE: Record<EligibilityErrorCode, number> = {
  COVERAGE_OUTSIDE: 422,
  COVERAGE_INTERCITY_DISABLED: 422,
  COVERAGE_AMBIGUOUS: 422,
  COVERAGE_SETUP_UNAVAILABLE: 503,
  COVERAGE_UNRESOLVED: 422,
  COVERAGE_PROVIDER_UNAVAILABLE: 503,
  INVALID_REQUEST: 400,
  INVALID_ENDPOINT_COMBINATION: 422,
  GENERAL_MOVES_DISABLED: 409,
  BRANCH_MOVES_DISABLED: 409,
  BRANCH_NOT_FOUND: 422,
  BRANCH_UNAVAILABLE: 409,
  BRANCH_DATA_INCOMPLETE: 503,
  DIRECTION_DISABLED: 409,
  CONTEXT_LOCKED: 409,
  ELIGIBILITY_UNAVAILABLE: 503,
};

export class QuoteEligibilityError extends Error {
  readonly status: number;

  constructor(
    readonly code: EligibilityErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "QuoteEligibilityError";
    this.status = STATUS_BY_CODE[code];
  }
}

export const ELIGIBILITY_DERIVED_FIELDS = new Set([
  "serviceMode",
  "storageBranchId",
  "storageMoveType",
  "storageBranchBrand",
  "storageBranchGooglePlaceId",
  "storageBranchName",
  "storageBranchAddress",
  "storageBranchSnapshot",
  "eligibilityCheckedAt",
  "eligibilityVersion",
]);

function hasOwn(input: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function existingBranchSelections(existing?: Quote): {
  fromBranchId: string | null;
  toBranchId: string | null;
} {
  const transfer = storageTransfer(existing?.storageBranchSnapshot);
  if (transfer) return { fromBranchId: transfer.origin.id, toBranchId: transfer.destination.id };
  if (!existing?.storageBranchId) return { fromBranchId: null, toBranchId: null };
  if (existing.storageMoveType === "out_of_storage") {
    return { fromBranchId: existing.storageBranchId, toBranchId: null };
  }
  if (existing.storageMoveType === "into_storage") {
    return { fromBranchId: null, toBranchId: existing.storageBranchId };
  }
  throw new QuoteEligibilityError(
    "INVALID_REQUEST",
    "The existing quote has branch data without a valid direction",
  );
}

async function loadBranch(
  branchId: string,
  executor: any,
  lockAvailability: boolean,
): Promise<UstorageBranch> {
  let branchQuery = executor
    .select()
    .from(ustorageBranches)
    .where(eq(ustorageBranches.id, branchId))
    .limit(1);
  if (lockAvailability) branchQuery = branchQuery.for("update");
  const [branch] = await branchQuery;
  if (!branch) {
    throw new QuoteEligibilityError("BRANCH_NOT_FOUND", "The selected storage branch does not exist", {
      branchId,
    });
  }
  if (branch.catalogStatus !== "official" || !branch.isActive) {
    throw new QuoteEligibilityError("BRANCH_UNAVAILABLE", "The selected storage branch is not currently available", {
      branchId,
      name: branch.name,
    });
  }
  if (!branch.address || !branch.googlePlaceId || !branch.lat || !branch.lng) {
    throw new QuoteEligibilityError(
      "BRANCH_DATA_INCOMPLETE",
      "The selected storage branch is temporarily unavailable because its verified location is incomplete",
      { branchId },
    );
  }
  return branch;
}

function branchSnapshot(branch: UstorageBranch) {
  return {
    id: branch.id,
    externalId: branch.externalId,
    brand: branch.brand,
    name: branch.name,
    address: branch.address,
    googlePlaceId: branch.googlePlaceId,
    mapsUrl: branch.mapsUrl,
    lat: branch.lat,
    lng: branch.lng,
    sourceVersion: branch.sourceVersion,
  };
}

export async function resolveQuoteEligibility(
  input: QuoteEligibilityInput,
  existing?: Quote,
  executor: any = db,
  lockAvailability = false,
): Promise<Partial<Quote>> {
  try {
    for (const field of ["storageOriginAreaM2", "storageOriginHeightM"] as const) {
      if (input[field] != null && positiveStorageMeasurement(input[field]) === null) {
        throw new QuoteEligibilityError("INVALID_REQUEST", `${field} must be positive and finite or null`);
      }
    }
    for (const field of ["fromBranchId", "toBranchId"] as const) {
      if (!hasOwn(input, field)) continue;
      const value = input[field];
      if (value !== null && value !== undefined && (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > 100
      )) {
        throw new QuoteEligibilityError(
          "INVALID_REQUEST",
          `${field} must be a valid branch ID or null`,
          { field },
        );
      }
    }
    for (const field of ["fromAddress", "toAddress"] as const) {
      if (!hasOwn(input, field)) continue;
      const value = input[field];
      if (typeof value !== "string" || !value.trim() || value.length > 500) {
        throw new QuoteEligibilityError(
          "INVALID_REQUEST",
          `${field} must be a non-empty address of at most 500 characters`,
          { field },
        );
      }
    }

    let settingsQuery = executor.select().from(ustorageSettings).limit(1);
    if (lockAvailability) settingsQuery = settingsQuery.for("update");
    const [settings] = await settingsQuery;
    if (!settings) {
      throw new QuoteEligibilityError(
        "ELIGIBILITY_UNAVAILABLE",
        "Service availability is temporarily unavailable. Please try again.",
      );
    }

    const previous = existingBranchSelections(existing);
    const fromBranchId = hasOwn(input, "fromBranchId")
      ? input.fromBranchId ?? null
      : previous.fromBranchId;
    const toBranchId = hasOwn(input, "toBranchId")
      ? input.toBranchId ?? null
      : previous.toBranchId;

    const fromAddress = input.fromAddress ?? existing?.fromAddress;
    const toAddress = input.toAddress ?? existing?.toAddress;
    await checkServiceCoverage({fromAddress,toAddress,fromBranchId,toBranchId},executor,
      {lock:lockAvailability,requireBoth:input.isPartial === false || (input.isPartial == null && existing?.isPartial !== true)});
    if (!fromAddress || !toAddress) {
      throw new QuoteEligibilityError(
        "INVALID_REQUEST",
        "Both origin and destination are required to determine service eligibility",
      );
    }

    if (!fromBranchId && !toBranchId) {
      if (!settings.generalMovesEnabled) {
        throw new QuoteEligibilityError(
          "GENERAL_MOVES_DISABLED",
          "General point-to-point moves are not currently available. Select an approved storage branch.",
        );
      }
      return {
        fromAddress,
        toAddress,
        serviceMode: "general_point_to_point",
        storageBranchId: null,
        storageMoveType: null,
        storageBranchBrand: null,
        storageBranchGooglePlaceId: null,
        storageBranchName: null,
        storageBranchAddress: null,
        storageBranchSnapshot: null,
        eligibilityCheckedAt: new Date(),
        eligibilityVersion: 1,
      };
    }

    if (!settings.branchMovesEnabled) {
      throw new QuoteEligibilityError(
        "BRANCH_MOVES_DISABLED",
        "Moves connected to a storage branch are not currently available",
      );
    }

    // Legacy fields describe the destination when both endpoints are storage.
    // The independent origin identity remains in the nullable snapshot extension.
    const direction: StorageDirection = toBranchId ? "into_storage" : "out_of_storage";
    if (fromBranchId && settings.outOfStorageEnabled === false) {
      throw new QuoteEligibilityError(
        "DIRECTION_DISABLED",
        "Moves departing from a storage branch are not currently available",
        { direction },
      );
    }
    if (toBranchId && settings.intoStorageEnabled === false) {
      throw new QuoteEligibilityError(
        "DIRECTION_DISABLED",
        "Moves arriving at a storage branch are not currently available",
        { direction },
      );
    }

    const branch = await loadBranch(
      (toBranchId ?? fromBranchId)!,
      executor,
      lockAvailability,
    );
    const canonicalAddress = branch.address!;
    const origin = fromBranchId && toBranchId
      ? await loadBranch(fromBranchId, executor, lockAvailability) : null;
    const oldOrigin = transferOriginMeasurements(existing?.storageBranchSnapshot);
    if (existing?.storageMoveType === "out_of_storage") {
      oldOrigin.storageOriginAreaM2 ??= existing.storageExistingAreaM2 ?? null;
      oldOrigin.storageOriginHeightM ??= existing.storageExistingHeightM ?? null;
    }
    const originChanged = Boolean(existing && previous.fromBranchId !== fromBranchId);
    const originMeasurement = (key: "storageOriginAreaM2" | "storageOriginHeightM", old: unknown) => {
      // Explicit measurements describe the origin selected by this request.
      // Only inherited measurements belong to the retired branch.
      if (hasOwn(input, key)) return positiveStorageMeasurement(input[key]);
      return originChanged ? null : positiveStorageMeasurement(old);
    };
    return {
      fromAddress: origin?.address || (fromBranchId ? canonicalAddress : fromAddress),
      toAddress: toBranchId ? canonicalAddress : toAddress,
      serviceMode: "branch_connected",
      storageBranchId: branch.id,
      storageMoveType: direction,
      storageBranchBrand: branch.brand,
      storageBranchGooglePlaceId: branch.googlePlaceId,
      storageBranchName: branch.name,
      storageBranchAddress: canonicalAddress,
      storageBranchSnapshot: {
        ...branchSnapshot(branch),
        ...(fromBranchId ? { originEvidence: {
          areaM2: originMeasurement("storageOriginAreaM2", oldOrigin.storageOriginAreaM2),
          heightM: originMeasurement("storageOriginHeightM", oldOrigin.storageOriginHeightM),
        } } : {}),
        ...(origin ? { transfer: {
          origin: branchSnapshot(origin),
          destination: branchSnapshot(branch),
          originAreaM2: originMeasurement("storageOriginAreaM2", oldOrigin.storageOriginAreaM2),
          originHeightM: originMeasurement("storageOriginHeightM", oldOrigin.storageOriginHeightM),
        } } : {}),
      },
      eligibilityCheckedAt: new Date(),
      eligibilityVersion: 1,
    };
  } catch (error) {
    if (error instanceof CoverageError) throw new QuoteEligibilityError(error.code,error.message,error.details);
    if (error instanceof QuoteEligibilityError) throw error;
    console.error("[QuoteEligibility] Availability check failed:", error);
    throw new QuoteEligibilityError(
      "ELIGIBILITY_UNAVAILABLE",
      "Service availability could not be verified. Please try again.",
    );
  }
}

export function assertNoDerivedEligibilityFields(input: object): void {
  const supplied = Array.from(ELIGIBILITY_DERIVED_FIELDS).filter((field) => hasOwn(input, field));
  if (supplied.length > 0) {
    throw new QuoteEligibilityError(
      "INVALID_REQUEST",
      "Service classification and branch details are determined by the server",
      { fields: supplied },
    );
  }
}

export function shouldRecalculateEligibility(input: QuoteEligibilityInput, existing?: Quote): boolean {
  return (
    !existing ||
    hasOwn(input, "fromAddress") ||
    hasOwn(input, "toAddress") ||
    hasOwn(input, "fromBranchId") ||
    hasOwn(input, "toBranchId") ||
    hasOwn(input, "storageOriginAreaM2") ||
    hasOwn(input, "storageOriginHeightM") ||
    (hasOwn(input, "isPartial") && input.isPartial === false && existing.isPartial !== false)
  );
}