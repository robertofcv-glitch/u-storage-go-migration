import { sql, eq } from "drizzle-orm";
import { db } from "../db";
import { cities, ustorageBranches, type UstorageBranch } from "@shared/schema";
import {
  CoverageError, cityForCoveragePoint, evaluateCoveragePair, geometriesOverlap,
  validateCoverageGeometry, validCoveragePoint,
  type CoverageCity, type CoverageGeometry, type CoveragePoint,
} from "@shared/serviceCoverage";

export { CoverageError };
type Area = { draft: CoverageGeometry|null; published: CoverageGeometry|null; draftVersion: number; publishedVersion: number };
export type CoverageState = { revision: number; enabled: boolean; allowIntercity: boolean; installed: boolean;
  areas: Record<string,Area>; audit: Array<{actorId:string;at:string;action:string;version:number;cityId?:string}> };
export const COVERAGE_LOCK = 7300220;
/** Same transaction lock for publication, city activation and quote persistence.
 * No cached eligibility is authority. Hold until the final quote write commits. */
export async function loadCoverageState(executor: any = db, lock = false): Promise<CoverageState> {
  if(lock) await executor.execute(sql`SELECT pg_advisory_xact_lock(${COVERAGE_LOCK})`);
  const present = await executor.execute(sql`SELECT to_regclass('public.city_service_coverage') AS name`);
  if(!present.rows[0]?.name) return {revision:0,enabled:false,allowIntercity:false,areas:{},audit:[],installed:false};
  const rows=await executor.execute(sql`SELECT * FROM city_service_coverage WHERE id='platform'`);
  const r=rows.rows[0];
  if(!r) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
  return {revision:r.revision,enabled:r.enabled,allowIntercity:r.allow_intercity,areas:r.areas,audit:r.audit,installed:true};
}
export async function publishedCoverage(state: CoverageState, executor: any = db): Promise<CoverageCity[]> {
  const active=await executor.select().from(cities).where(eq(cities.isActive,true));
  const result: CoverageCity[]=[];
  for(const city of active) {
    const published=state.areas[city.id]?.published;
    if(!published) {
      if(state.enabled) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
      continue;
    }
    try { result.push({id:city.id,name:city.name,nameEs:city.nameEs,timezone:city.timezone,geometry:validateCoverageGeometry(published)}); }
    catch { throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE"); }
  }
  for(let i=0;i<result.length;i++) for(let j=i+1;j<result.length;j++)
    if(geometriesOverlap(result[i].geometry,result[j].geometry)) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
  return result;
}
type EndpointInput = {fromAddress?:string|null;toAddress?:string|null;fromPlaceId?:string|null;toPlaceId?:string|null;fromBranchId?:string|null;toBranchId?:string|null};
const cache=new Map<string,{at:number;point:CoveragePoint}>();
/** Compare whole provider labels, never fuzzy street/city names or proximity.
 * Punctuation/case/accents do not change identity; tokens, numbers and units do. */
export function canonicalCoverageAddress(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
}
export function selectCoverageSearchCandidate(address:string, places:unknown): any {
  if(!Array.isArray(places) || places.length===0) throw new CoverageError("COVERAGE_UNRESOLVED");
  if(places.length===1) return places[0];
  const requested=canonicalCoverageAddress(address);
  const exact=places.filter(place=>{
    if(typeof place?.formattedAddress!=="string") return false;
    const labels=[place.formattedAddress];
    if(typeof place?.displayName?.text==="string") labels.push(`${place.displayName.text}, ${place.formattedAddress}`);
    return labels.some(label=>canonicalCoverageAddress(label)===requested);
  });
  if(exact.length!==1) throw new CoverageError("COVERAGE_UNRESOLVED");
  return exact[0];
}
/** Bounded successful provider resolution only. Client coordinates/eligible flags are never read.
 * SearchText is used for legacy/saved free-text inputs, Details for selected place IDs. */
export async function resolveCoverageLocation(address?:string|null, placeId?:string|null): Promise<CoveragePoint> {
  if(!address?.trim() && !placeId) throw new CoverageError("COVERAGE_UNRESOLVED");
  if((address?.length||0)>500 || (placeId && (!/^[A-Za-z0-9_-]{1,250}$/.test(placeId)))) throw new CoverageError("COVERAGE_UNRESOLVED");
  const key=placeId ? `place:${placeId}` : `address:${address!.trim().toLowerCase()}`;
  const hit=cache.get(key); if(hit && Date.now()-hit.at<300000) return hit.point;
  const apiKey=process.env.GOOGLE_PLACES_API_KEY;
  if(!apiKey) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
  try {
    const response=await fetch(placeId ? `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}` : "https://places.googleapis.com/v1/places:searchText",{
      method:placeId ? "GET" : "POST", signal:AbortSignal.timeout(7000),
      headers:{"Content-Type":"application/json","X-Goog-Api-Key":apiKey,"X-Goog-FieldMask":placeId ? "location" : "places.location,places.formattedAddress,places.displayName"},
      ...(placeId ? {} : {body:JSON.stringify({textQuery:address,regionCode:"MX",pageSize:2})}),
    });
    if(!response.ok) throw new CoverageError([400,401,403].includes(response.status) ? "COVERAGE_SETUP_UNAVAILABLE" : "COVERAGE_PROVIDER_UNAVAILABLE");
    const body=await response.json();
    const location=placeId ? body.location : selectCoverageSearchCandidate(address!,body.places).location;
    const point={lat:location?.latitude,lng:location?.longitude};
    if(!validCoveragePoint(point)) throw new CoverageError("COVERAGE_UNRESOLVED");
    if(cache.size>=500) cache.delete(cache.keys().next().value!);
    cache.set(key,{at:Date.now(),point}); return point;
  } catch(error) {
    if(error instanceof CoverageError) throw error;
    throw new CoverageError("COVERAGE_PROVIDER_UNAVAILABLE");
  }
}
export async function canonicalCoverageBranch(id:string, executor:any=db) {
  const [branch]=await executor.select().from(ustorageBranches).where(eq(ustorageBranches.id,id)).limit(1);
  const point={lat:Number(branch?.lat),lng:Number(branch?.lng)};
  if(!branch || branch.catalogStatus!=="official" || !branch.isActive || !branch.lat || !branch.lng || !branch.googlePlaceId || !branch.address || !validCoveragePoint(point))
    throw new CoverageError("COVERAGE_UNRESOLVED");
  return {branch,point};
}
/** Coverage is optional for capture, not a promise of operational service.
 * A savepoint keeps a failed optional SQL read from poisoning the quote writer.
 * Admin test/publication paths remain strict; known geographic denials remain denials. */
async function optionalCoverage<T>(executor:any, work:(tx:any)=>Promise<T>, fallback:()=>T):Promise<T> {
  try {
    return await executor.transaction(work);
  } catch(error) {
    if(error instanceof CoverageError &&
      ["COVERAGE_OUTSIDE","COVERAGE_INTERCITY_DISABLED","COVERAGE_AMBIGUOUS"].includes(error.code)) throw error;
    return fallback();
  }
}
function coverageReview() {
  return {ok:true as const,enabled:false,revision:0,from:undefined,to:undefined,
    reviewRequired:true as const,reason:"COVERAGE_UNVERIFIED" as const};
}
export async function checkServiceCoverage(input: EndpointInput, executor:any=db, options:{lock?:boolean;requireBoth?:boolean;force?:boolean}={}) {
  if(options.force) return checkServiceCoverageStrict(input,executor,options);
  return optionalCoverage(executor, tx=>checkServiceCoverageStrict(input,tx,options),coverageReview);
}
async function checkServiceCoverageStrict(input: EndpointInput, executor:any, options:{lock?:boolean;requireBoth?:boolean;force?:boolean}) {
  const state=await loadCoverageState(executor,options.lock);
  if(!state.enabled && !options.force) return {ok:true as const,enabled:false,revision:state.revision,from:undefined,to:undefined};
  const areas=await publishedCoverage(state,executor);
  if(!areas.length) throw new CoverageError("COVERAGE_SETUP_UNAVAILABLE");
  let from:CoveragePoint|undefined, to:CoveragePoint|undefined;
  const endpoint=async(side:"from"|"to")=>{
    const id=input[`${side}BranchId`];
    const address=input[`${side}Address`], place=input[`${side}PlaceId`];
    if(id) return (await canonicalCoverageBranch(id,executor)).point;
    if(address?.trim() && address.trim()!=="Pending" || place) return resolveCoverageLocation(address,place);
    if(options.requireBoth) throw new CoverageError("COVERAGE_UNRESOLVED");
    return undefined;
  };
  let resolutionFailure:CoverageError|undefined;
  const resolve=async(side:"from"|"to")=>{
    try {return await endpoint(side);}
    catch(error) {
      if(error instanceof CoverageError && ["COVERAGE_UNRESOLVED","COVERAGE_SETUP_UNAVAILABLE","COVERAGE_PROVIDER_UNAVAILABLE"].includes(error.code)) {
        resolutionFailure=error;return undefined;
      }
      throw error;
    }
  };
  [from,to]=await Promise.all([resolve("from"),resolve("to")]);
  try {
    // A failed lookup is not a denial, but cannot erase a geographic denial
    // independently established by the other endpoint (especially a branch ID).
    const result=evaluateCoveragePair(areas,from,to,state.allowIntercity);
    if(resolutionFailure) throw resolutionFailure;
    return {ok:true as const,enabled:state.enabled,revision:state.revision,...result};
  } catch(error) {
    if(error instanceof CoverageError) {
      const evidence=(point:CoveragePoint|undefined)=>{
        if(!point) return undefined;
        try {const c=cityForCoveragePoint(areas,point);return {point,cityId:c.id,cityName:c.name,timezone:c.timezone};}
        catch {return {point};}
      };
      throw new CoverageError(error.code,{...error.details,from:evidence(from),to:evidence(to),revision:state.revision,enabled:state.enabled});
    }
    throw error;
  }
}
/** Quote-only branch discovery. Catalog reads and branch policy stay mandatory;
 * only the optional polygon/context lookup is allowed to degrade. */
export async function coveredQuoteBranches(executor:any=db, context?:EndpointInput) {
  return (await coveredQuoteBranchCatalog(executor,context)).branches;
}
export async function coveredQuoteBranchCatalog(executor:any=db, context?:EndpointInput) {
  const fallback=():CoverageState=>({revision:0,enabled:false,allowIntercity:false,installed:false,areas:{},audit:[]});
  const state=await optionalCoverage(executor,tx=>loadCoverageState(tx),fallback);
  const result=await optionalCoverage(executor,tx=>coveredBranches(state,tx,context),()=>null);
  return {branches:result ?? await coveredBranches(fallback(),executor),revision:state.revision,
    reviewRequired:!state.installed || (state.enabled && result===null)};
}
/** New editable finalization only; do not call from historical reads/payment receipts. */
export async function revalidateQuoteCoverage(quote:any,executor:any) {
  return checkServiceCoverage({
    fromAddress:quote.fromAddress,toAddress:quote.toAddress,
    fromBranchId:quote.storageMoveType==="out_of_storage"?quote.storageBranchId:null,
    toBranchId:quote.storageMoveType==="into_storage"?quote.storageBranchId:null,
  },executor,{lock:true,requireBoth:true});
}
export async function coveredBranches(state:CoverageState, executor:any=db, context?:EndpointInput):Promise<Array<UstorageBranch & {cityId?:string}>> {
  const branches=await executor.select().from(ustorageBranches);
  const eligible=branches.filter((b:any)=>b.catalogStatus==="official"&&b.isActive&&b.address&&b.googlePlaceId&&b.lat&&b.lng);
  if(!state.enabled) return eligible;
  const areas=await publishedCoverage(state,executor);
  let contextCity:string|undefined;
  if(context && !state.allowIntercity) {
    const result=await checkServiceCoverage(context,executor);
    // An unresolved context cannot choose a city, but known published polygons
    // still exclude outside warehouses. Only unavailable geometry falls back.
    contextCity=result.from?.cityId || result.to?.cityId;
  }
  return eligible.flatMap((branch:any)=>{
    try {
      const point={lat:Number(branch.lat),lng:Number(branch.lng)};
      const city=cityForCoveragePoint(areas,point);
      return !contextCity || city.id===contextCity ? [{...branch,cityId:city.id}] : [];
    } catch {return [];}
  });
}
export async function reviseCoverageForCityMutation(executor:any) {
  const state=await loadCoverageState(executor,true);
  if(state.installed) {state.revision++;await saveCoverageState(state,executor);}
  return state;
}
export async function assertBranchCovered(id:string,executor:any=db) {
  await checkServiceCoverage({fromBranchId:id},executor);
}
export async function saveCoverageState(state:CoverageState,executor:any) {
  await executor.execute(sql`UPDATE city_service_coverage SET revision=${state.revision}, enabled=${state.enabled},
    allow_intercity=${state.allowIntercity},areas=${JSON.stringify(state.areas)}::jsonb,audit=${JSON.stringify(state.audit)}::jsonb WHERE id='platform'`);
}
