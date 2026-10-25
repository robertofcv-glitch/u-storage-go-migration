export type CoverageGeometry = { type: "MultiPolygon"; coordinates: number[][][][] };
export type CoverageResult = {
  ok: boolean; code?: string; revision: number; enabled: boolean;
  from?: { point: { lat: number; lng: number }; cityId: string; cityName: string; timezone: string };
  to?: { point: { lat: number; lng: number }; cityId: string; cityName: string; timezone: string };
};
export type CoverageCheck = {
  fromAddress?: string; toAddress?: string; fromPlaceId?: string; toPlaceId?: string;
  fromBranchId?: string | null; toBranchId?: string | null;
};
export type CoverageCheckError = Error & { code?: string; result: CoverageResult };

export async function checkCoverage(body: CoverageCheck): Promise<CoverageResult> {
  const response = await fetch("/api/coverage/check", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const evidence = { ...result, ok: false } as CoverageResult;
    throw Object.assign(new Error(result.message || "Coverage check unavailable"), { code: result.code, result: evidence }) as CoverageCheckError;
  }
  return result;
}
