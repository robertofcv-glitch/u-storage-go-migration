export type CoverageGeometry = { type: "MultiPolygon"; coordinates: number[][][][] };
export type CoverageResult = {
  ok: boolean; code?: string; revision: number; enabled: boolean;
  reviewRequired?: boolean; reason?: "COVERAGE_UNVERIFIED";
  from?: { point: { lat: number; lng: number }; cityId: string; cityName: string; timezone: string };
  to?: { point: { lat: number; lng: number }; cityId: string; cityName: string; timezone: string };
};
export type CoverageCheck = {
  fromAddress?: string; toAddress?: string; fromPlaceId?: string; toPlaceId?: string;
  fromBranchId?: string | null; toBranchId?: string | null;
};
export type CoverageCheckError = Error & { code?: string; result: CoverageResult };

export async function checkCoverage(body: CoverageCheck): Promise<CoverageResult> {
  const unverified = ():CoverageResult => ({ok:true,enabled:false,revision:0,reviewRequired:true,reason:"COVERAGE_UNVERIFIED"});
  let response:Response;
  let result:any;
  try {
    response = await fetch("/api/coverage/check", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal:AbortSignal.timeout(10000),
    });
  } catch { return unverified(); }
  if(response.status>=500) return unverified();
  try { result = await response.json(); }
  catch {
    if(response.ok) return unverified();
    result={};
  }
  if (!response.ok) {
    if(["COVERAGE_SETUP_UNAVAILABLE","COVERAGE_PROVIDER_UNAVAILABLE","COVERAGE_UNRESOLVED"].includes(result.code)) return unverified();
    const evidence = { ...result, ok: false } as CoverageResult;
    throw Object.assign(new Error(result.message || "Coverage check unavailable"), { code: result.code, result: evidence }) as CoverageCheckError;
  }
  if(typeof result.ok!=="boolean" || typeof result.enabled!=="boolean") return unverified();
  return result;
}
