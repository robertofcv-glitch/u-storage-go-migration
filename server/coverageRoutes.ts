import type { Express, RequestHandler } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { cities, quotes, ustorageBranches } from "@shared/schema";
import { CoverageError, geometryContains, geometriesOverlap, validateCoverageGeometry, cityForCoveragePoint } from "@shared/serviceCoverage";
import { checkServiceCoverage, coveredBranches, loadCoverageState, publishedCoverage, saveCoverageState, resolveCoverageLocation, type CoverageState } from "./services/serviceCoverage";
import { getActiveUserId } from "./authMiddleware";

export function sendCoverageError(res:any,error:unknown) {
  if(!(error instanceof CoverageError)) return false;
  res.status(["COVERAGE_SETUP_UNAVAILABLE","COVERAGE_PROVIDER_UNAVAILABLE"].includes(error.code)?503:422)
    .json({ok:false,code:error.code,message:error.code,...error.details}); return true;
}
const fail=(status:number,message:string)=>Object.assign(new Error(message),{status});
function expectRevision(body:any,state:CoverageState) {
  if(!state.installed) throw fail(503,"Coverage schema is not installed. Reviewed migration is required.");
  if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==state.revision) throw fail(409,"Coverage changed. Reload before saving.");
}
const areaFor=(s:CoverageState,id:string)=>s.areas[id] || {draft:null,published:null,draftVersion:0,publishedVersion:0};
async function dto(state:CoverageState,id:string,executor:any=db) {
  const branches=await executor.select().from(ustorageBranches);
  return {revision:state.revision,enabled:state.enabled,allowIntercity:state.allowIntercity,installed:state.installed,
    ...areaFor(state,id),audit:state.audit.filter(a=>!a.cityId||a.cityId===id),
    branches:branches.filter((b:any)=>b.catalogStatus==="official")};
}
async function validatePublication(state:CoverageState,id:string,geometry:unknown,executor:any) {
  const validated=geometry===null ? null : validateCoverageGeometry(geometry);
  // Check all published cities, including inactive: reactivation must not introduce overlap.
  for(const [other,area] of Object.entries(state.areas)) if(other!==id && area.published && validated &&
    geometriesOverlap(validated,validateCoverageGeometry(area.published))) throw fail(422,"City interiors must not overlap.");
  const [city]=await executor.select().from(cities).where(eq(cities.id,id));
  if(!city) throw fail(404,"City not found");
  return validated;
}
async function impact(state:CoverageState,id:string,geometry:unknown,executor:any) {
  const next=await validatePublication(state,id,geometry,executor);
  const previous=areaFor(state,id).published;
  const branches=await executor.select().from(ustorageBranches);
  const includedBranches:any[]=[],excludedBranches:any[]=[];
  for(const b of branches.filter((b:any)=>b.catalogStatus==="official"&&b.isActive&&b.lat&&b.lng)) {
    const point={lat:Number(b.lat),lng:Number(b.lng)};
    const before=previous?geometryContains(previous,point):false, after=next?geometryContains(next,point):false;
    if(before!==after) (after?includedBranches:excludedBranches).push({id:b.id,name:b.name});
  }
  // Conservative review scope: all editable quotes may need geographic revalidation.
  // No private quote data, client identities or address text leave this endpoint.
  const count=await executor.execute(sql`SELECT count(*)::int AS count FROM quotes q
    WHERE NOT EXISTS (SELECT 1 FROM quote_offer_revisions o WHERE o.quote_id=q.id AND o.sent_at IS NOT NULL)
    AND COALESCE(q.commercial_stage,'') NOT IN ('confirmed','closed_won','cancelled')`);
  return {includedBranches,excludedBranches,editableQuoteCount:count.rows[0]?.count||0,
    editableQuoteImpact:"All editable quotes will be revalidated on their next endpoint edit or finalization; no quotes are rewritten.",
    immutableCommitmentsPreserved:true};
}
export function registerCoverageRoutes(app:Express,requireAdmin:RequestHandler,settingsAuthority:RequestHandler) {
  const wrap=(fn:(req:any,res:any)=>Promise<unknown>):RequestHandler=>async(req,res)=>{
    try{await fn(req,res);}catch(error){
      if(sendCoverageError(res,error)) return;
      const status=(error as any).status || ((error as Error).message.startsWith("Invalid service area:")?422:503);
      res.status(status).json({message:status===503?"Coverage configuration is unavailable.":(error as Error).message});
    }
  };
  app.get("/api/coverage",wrap(async(_req,res)=>{
    const state=await loadCoverageState();
    const areas=await publishedCoverage(state);
    const all=await db.select().from(ustorageBranches);
    const branches=all.flatMap(b=>{
      if(b.catalogStatus!=="official" || !b.isActive || !b.address || !b.googlePlaceId || !b.lat || !b.lng) return [];
      try {return [{...b,cityId:cityForCoveragePoint(areas,{lat:Number(b.lat),lng:Number(b.lng)}).id}];} catch {return [];}
    });
    const active=await db.select().from(cities).where(eq(cities.isActive,true));
    const ready=areas.length>0 && active.length===areas.length && areas.every(c=>branches.some(b=>b.cityId===c.id));
    res.set("Cache-Control","no-store").json({revision:state.revision,enabled:state.enabled,allowIntercity:state.allowIntercity,
      ready,cities:areas,branches:branches.map((b:any)=>({id:b.id,name:b.name,address:b.address,lat:b.lat,lng:b.lng,googlePlaceId:b.googlePlaceId,cityId:b.cityId}))});
  }));
  app.post("/api/coverage/check",wrap(async(req,res)=>{
    const result=await checkServiceCoverage(req.body,db,{requireBoth:false});
    res.set("Cache-Control","no-store").json(result);
  }));
  const admin=[requireAdmin,settingsAuthority];
  app.patch("/api/admin/cities/coverage-policy",...admin,wrap(async(req,res)=>{
    const result=await db.transaction(async tx=>{
      const state=await loadCoverageState(tx,true); expectRevision(req.body,state);
      for(const field of ["enabled","allowIntercity"]) if(field in req.body && typeof req.body[field]!=="boolean") throw fail(400,"Expected boolean policy");
      const candidate={...state,enabled:req.body.enabled??state.enabled,allowIntercity:req.body.allowIntercity??state.allowIntercity};
      if(candidate.enabled) {
        const areas=await publishedCoverage(candidate,tx), branches=await coveredBranches(candidate,tx);
        if(!areas.length || !branches.length) throw fail(409,"Publish reviewed city areas and eligible branches before activation.");
        for(const c of areas) if(!branches.some((b:any)=>b.cityId===c.id)) throw fail(409,"Every active city needs an eligible covered branch.");
      }
      candidate.revision++;
      candidate.audit=[...candidate.audit,{actorId:getActiveUserId(req)!,at:new Date().toISOString(),action:"policy",version:candidate.revision}];
      await saveCoverageState(candidate,tx); return candidate;
    });
    res.json({revision:result.revision,enabled:result.enabled,allowIntercity:result.allowIntercity});
  }));
  app.get("/api/admin/cities/:id/coverage",...admin,wrap(async(req,res)=>res.json(await dto(await loadCoverageState(),req.params.id))));
  app.put("/api/admin/cities/:id/coverage",...admin,wrap(async(req,res)=>{
    const result=await db.transaction(async tx=>{
      const state=await loadCoverageState(tx,true); expectRevision(req.body,state);
      const [city]=await tx.select().from(cities).where(eq(cities.id,req.params.id));
      if(!city) throw fail(404,"City not found");
      const geometry=req.body.geometry===null ? null : validateCoverageGeometry(req.body.geometry);
      const prior=areaFor(state,req.params.id);
      state.areas[req.params.id]={...prior,draft:geometry,draftVersion:prior.draftVersion+1};
      state.revision++;
      state.audit.push({actorId:getActiveUserId(req)!,at:new Date().toISOString(),action:"draft",version:state.revision,cityId:req.params.id});
      await saveCoverageState(state,tx); return dto(state,req.params.id,tx);
    }); res.json(result);
  }));
  app.post("/api/admin/cities/:id/coverage/preview",...admin,wrap(async(req,res)=>{
    res.json(await db.transaction(async tx=>{
      const state=await loadCoverageState(tx,true); expectRevision(req.body,state);
      return impact(state,req.params.id,req.body.geometry,tx);
    }));
  }));
  app.post("/api/admin/cities/:id/coverage/test",...admin,wrap(async(req,res)=>{
    const state=await loadCoverageState(); expectRevision(req.body,state);
    const geometry=req.body.geometry===null ? null : validateCoverageGeometry(req.body.geometry);
    const point=await resolveCoverageLocation(req.body.fromAddress,req.body.fromPlaceId);
    const [city]=await db.select().from(cities).where(eq(cities.id,req.params.id));
    if(!city) throw fail(404,"City not found");
    const ok=!!geometry && geometryContains(geometry,point);
    res.json({ok,code:ok?undefined:"COVERAGE_OUTSIDE",revision:state.revision,enabled:state.enabled,
      from:{point,cityId:ok?city.id:undefined,cityName:ok?city.name:undefined,timezone:city.timezone}});
  }));
  app.post("/api/admin/cities/:id/coverage/publish",...admin,wrap(async(req,res)=>{
    res.json(await db.transaction(async tx=>{
      const state=await loadCoverageState(tx,true); expectRevision(req.body,state);
      const prior=areaFor(state,req.params.id);
      if(!Number.isInteger(req.body.expectedDraftVersion)||req.body.expectedDraftVersion!==prior.draftVersion || !prior.draftVersion) throw fail(409,"Draft changed. Save and preview again.");
      const geometry=await validatePublication(state,req.params.id,prior.draft,tx);
      state.areas[req.params.id]={...prior,published:geometry,publishedVersion:prior.publishedVersion+1};
      state.revision++;
      state.audit.push({actorId:getActiveUserId(req)!,at:new Date().toISOString(),action:"publish",version:state.revision,cityId:req.params.id});
      await saveCoverageState(state,tx); return dto(state,req.params.id,tx);
    }));
  }));
}
