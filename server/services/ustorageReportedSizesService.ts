import type { UstorageBranch } from "@shared/schema";
import { normalizeReportedStorageSizes, type ReportedStorageSize } from "@shared/existingStorageAssessment";
import type { AvailabilityFetcher } from "./ustorageAvailabilityService";

const ENDPOINT = "https://u-storage.com.mx/plugin/datos";
const MAX_BYTES = 2 * 1024 * 1024;
export type ReportedSizesResult = {
  branchId: string;
  branchGooglePlaceId: string;
  checkedAt: string;
  status: "reported" | "empty" | "unavailable" | "wrong_branch" | "format_error" | "rate_limited";
  coverage: "partial";
  source: "official_online_listing";
  limitation: "historical_and_unavailable_sizes_not_proven";
  options: ReturnType<typeof normalizeReportedStorageSizes>;
  retryable: boolean;
};

/** The live plugin groups rows by external branch ID then type then unit ID.
 * It is an online listing, not evidence of all historical/occupied unit sizes.
 * Never filter by availability or require a rentable code/price for size use. */
export function normalizeReportedSizesPayload(payload: unknown, branch: UstorageBranch):
  { status: "reported" | "empty" | "wrong_branch" | "format_error"; options: ReportedSizesResult["options"] } {
  const empty = (status: "wrong_branch" | "format_error") => ({ status, options: [] });
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !branch.externalId || !branch.googlePlaceId)
    return empty("format_error");
  const root = payload as Record<string, unknown>;
  const group = root[branch.externalId];
  if (!group || typeof group !== "object" || Array.isArray(group))
    return Object.keys(root).length ? empty("wrong_branch") : { status: "empty", options: [] };
  // Fail closed on mixed branches rather than trusting rows from a nearby branch.
  if (Object.keys(root).some(key => key !== branch.externalId)) return empty("wrong_branch");
  const rows: ReportedStorageSize[] = [];
  for (const category of Object.values(group)) {
    if (!category || typeof category !== "object" || Array.isArray(category)) return empty("format_error");
    for (const row of Object.values(category)) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return empty("format_error");
      const unit = row as Record<string, unknown>;
      if ((unit.branchExternalId != null && String(unit.branchExternalId) !== branch.externalId)
        || (unit.branchGooglePlaceId != null && unit.branchGooglePlaceId !== branch.googlePlaceId))
        return empty("wrong_branch");
      rows.push({ usableSizeM2: unit.me, heightM: unit.heig ?? unit.alto, capacityM3: unit.vol });
    }
  }
  const options = normalizeReportedStorageSizes(rows);
  return { status: options.length ? "reported" : "empty", options };
}

export function createUStorageReportedSizesAdapter(config: {
  fetcher?: AvailabilityFetcher; timeoutMs?: number; cacheMs?: number; now?: () => Date;
} = {}) {
  const cache = new Map<string, { at: number; value: ReportedSizesResult }>();
  const pending = new Map<string, Promise<ReportedSizesResult>>();
  return {
    async getReportedSizes(branch: UstorageBranch): Promise<ReportedSizesResult> {
      const key = JSON.stringify([branch.id, branch.externalId, branch.googlePlaceId]);
      const cached = cache.get(key);
      if (cached && Date.now() - cached.at < (config.cacheMs ?? 60_000)) return cached.value;
      const inFlight = pending.get(key);
      if (inFlight) return inFlight;
      const request = async (): Promise<ReportedSizesResult> => {
        const base = {
          branchId: branch.id, branchGooglePlaceId: branch.googlePlaceId || "",
          checkedAt: (config.now?.() ?? new Date()).toISOString(), coverage: "partial" as const,
          source: "official_online_listing" as const, limitation: "historical_and_unavailable_sizes_not_proven" as const,
        };
        const failure = (status: ReportedSizesResult["status"], retryable = true): ReportedSizesResult =>
          ({ ...base, status, retryable, options: [] });
        if (!branch.externalId || !branch.googlePlaceId || !branch.isActive || branch.catalogStatus !== "official")
          return failure("wrong_branch", false);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 5000);
        try {
          const url = new URL(ENDPOINT);
          url.searchParams.set("loc", branch.externalId);
          url.searchParams.set("buscador", "true");
          const response = await (config.fetcher ?? fetch)(url.toString(), {
            signal: controller.signal, redirect: "error",
            headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; UStorageGo/1.0)" },
          });
          if (!response.ok) return failure(response.status === 429 ? "rate_limited" : "unavailable");
          if (Number(response.headers.get("content-length")) > MAX_BYTES) return failure("format_error");
          const reader = response.body?.getReader();
          if (!reader) return failure("format_error");
          const chunks: Uint8Array[] = [];
          let length = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_BYTES) { await reader.cancel(); return failure("format_error"); }
            chunks.push(value);
          }
          const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const result = normalizeReportedSizesPayload(payload, branch);
          return { ...base, ...result, retryable: result.status === "format_error" };
        } catch { return failure("unavailable"); }
        finally { clearTimeout(timeout); }
      };
      // Short-cache failures too: avoid a provider outage becoming request fan-out.
      const work = request().then(value => {
        if (cache.size >= 100) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: Date.now(), value });
        return value;
      }).finally(() => pending.delete(key));
      pending.set(key, work);
      return work;
    },
  };
}

export const reportedStorageSizes = createUStorageReportedSizesAdapter();
