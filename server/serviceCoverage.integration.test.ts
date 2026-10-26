import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { cities, countries, cityServiceCoverage, ustorageBranches } from "@shared/schema";
import { registerCoverageRoutes } from "./coverageRoutes";
import { checkServiceCoverage, loadCoverageState, coveredBranches, coveredQuoteBranches, saveCoverageState, CoverageError, revalidateQuoteCoverage, selectCoverageSearchCandidate } from "./services/serviceCoverage";
import { resolveQuoteEligibility, QuoteEligibilityError } from "./services/quoteEligibilityService";
import { storage } from "./storage";
import type { CoverageGeometry } from "@shared/serviceCoverage";

const square=(x:number,y:number):CoverageGeometry=>({type:"MultiPolygon",coordinates:[[[[x,y],[x+2,y],[x+2,y+2],[x,y+2],[x,y]]]]});
test("published coverage contract: permissions, revisions, trusted endpoints, draft isolation, locks and historical reads",async()=>{
  await db.update(cities).set({isActive:false});
  const [country]=await db.insert(countries).values({code:"XX",name:"Synthetic Coverage Country",nameEs:"País de prueba",currency:"MXN",currencySymbol:"$"}).returning();
  await db.insert(cities).values([
    {id:"coverage-a",countryId:country.id,name:"Coverage A",isActive:true,timezone:"America/Mexico_City"},
    {id:"coverage-b",countryId:country.id,name:"Coverage B",isActive:false,timezone:"America/Mexico_City"},
  ]);
  const [base]=await db.select().from(ustorageBranches).limit(1);assert(base);
  await db.insert(ustorageBranches).values([
    {...base,id:"covered-branch",externalId:"covered-branch",googlePlaceId:"covered-place",address:"Covered branch",lat:"1",lng:"1",isActive:true,catalogStatus:"official"},
    {...base,id:"uncovered-branch",externalId:"uncovered-branch",googlePlaceId:"uncovered-place",address:"Uncovered branch",lat:"4",lng:"4",isActive:true,catalogStatus:"official"},
  ]);
  let calls=0;
  let exactSearches=0;
  const selectedAddress="Av. Prueba 52, Ciudad de México, México";
  const nativeFetch=globalThis.fetch;
  mock.method(globalThis,"fetch",async(input:any,init?:RequestInit)=>{
    const url=String(input);
    if(!url.startsWith("https://places.googleapis.com")) return nativeFetch(input,init);
    calls++;
    const text=init?.body?JSON.parse(String(init.body)).textQuery:"";
    if(text===selectedAddress) {
      exactSearches++;
      return Response.json({places:[
        {formattedAddress:"Av. Prueba 520, Otra Ciudad, México",location:{latitude:4,longitude:4}},
        {formattedAddress:"AV PRUEBA 52, CIUDAD DE MEXICO, MEXICO",displayName:{text:"Edificio Prueba"},location:{latitude:1,longitude:1}},
      ]});
    }
    if(text==="Provider fails") return Response.json({},{status:503});
    const p=text==="Outside address" || url.endsWith("/outside-place") ? {latitude:4,longitude:4}
      :text==="Other city" ? {latitude:6,longitude:6}:{latitude:1,longitude:1};
    return Response.json(init?.method==="POST"?{places:[{location:p}]}:{location:p});
  });
  process.env.GOOGLE_PLACES_API_KEY="synthetic_coverage_provider";
  const app=express();app.use(express.json());
  const requireAdmin:express.RequestHandler=(req,res,next)=>{
    if(req.get("x-admin")!=="yes"){res.sendStatus(401);return;}
    (req as any).clerkLocalUserId="synthetic-admin";next();
  };
  const settings:express.RequestHandler=(req,res,next)=>{
    if(req.get("x-settings")!=="yes"){res.sendStatus(403);return;}next();
  };
  registerCoverageRoutes(app,requireAdmin,settings);
  const server=createServer(app);await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const root=`http://127.0.0.1:${(server.address() as any).port}`;
  const request=async(path:string,method="GET",body?:unknown,headers:Record<string,string>={"x-admin":"yes","x-settings":"yes"})=>{
    const r=await nativeFetch(root+path,{method,headers:{"Content-Type":"application/json",...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,body:await r.json().catch(()=>null)};
  };
  const endpoint="/api/admin/cities/coverage-a/coverage";
  try {
    assert.equal((await request(endpoint,"GET",undefined,{})).status,401);
    assert.equal((await request(endpoint,"GET",undefined,{"x-admin":"yes"})).status,403);
    assert.equal((await request("/api/coverage")).body.enabled,false);
    assert.equal((await request("/api/admin/cities/coverage-policy","PATCH",{expectedRevision:0,enabled:true})).status,503);
    let saved=await request(endpoint,"PUT",{expectedRevision:0,geometry:square(0,0)});
    assert.equal(saved.status,200);
    assert.equal(saved.body.draftVersion,1);
    assert.equal((await request("/api/coverage")).body.cities.length,0,"draft must not leak");
    assert.equal((await checkServiceCoverage({fromAddress:"Outside address"})).enabled,false,"draft alone does not enforce eligibility");
    assert((await coveredQuoteBranches()).some(b=>b.id==="uncovered-branch"),"draft-only catalog retains non-blocking policy");
    assert.equal((await request(endpoint,"PUT",{expectedRevision:0,geometry:square(0,0)})).status,409);
    const preview=await request(endpoint+"/preview","POST",{expectedRevision:1,geometry:square(0,0)});
    assert.equal(preview.status,200);
    assert(preview.body.includedBranches.some((b:any)=>b.id==="covered-branch"));
    const published=await request(endpoint+"/publish","POST",{expectedRevision:1,expectedDraftVersion:1});
    assert.equal(published.status,200);
    assert.equal((await checkServiceCoverage({fromAddress:"Outside address"})).enabled,false,"publication alone does not activate enforcement");
    assert.equal(published.body.audit.at(-1).actorId,"synthetic-admin");
    const enabled=await request("/api/admin/cities/coverage-policy","PATCH",{expectedRevision:2,enabled:true});
    assert.equal(enabled.status,200);
    const publicData=(await request("/api/coverage")).body;
    assert.equal(publicData.allowIntercity,false);
    assert.equal(JSON.stringify(publicData).includes("synthetic-admin"),false);
    assert.equal(publicData.branches.length,1);
    // Selected Details identity passes, then persistence sees TWO Text Search
    // candidates. Only the complete canonical address match is authoritative,
    // not Google's ordering, a partial street match, or the client's coordinates.
    assert.equal((await checkServiceCoverage({fromAddress:selectedAddress,fromPlaceId:"selected-exact-place",toBranchId:"covered-branch"})).ok,true);
    const exactDraft=await storage.createQuote({fromAddress:selectedAddress,toAddress:"Covered branch",toBranchId:"covered-branch",isPartial:true,homeSize:"medium"});
    assert.equal(exactSearches,1,"persistence disambiguates two provider candidates");
    assert.equal((await coveredBranches(await loadCoverageState(),db,{fromAddress:selectedAddress})).length,1,"text-context branch discovery shares exact resolution");
    const exactFinalized=await storage.updateQuote(exactDraft.id,{isPartial:false});
    assert.equal(exactFinalized?.isPartial,false,"complete persistence accepts the verified exact address");
    assert.equal((await db.transaction(tx=>revalidateQuoteCoverage(exactFinalized,tx))).ok,true,"new-offer finalization uses the same exact identity");
    const candidate={formattedAddress:"Av. Prueba 52, Ciudad de México, México",displayName:{text:"Edificio Prueba"},location:{latitude:1,longitude:1}};
    assert.equal(selectCoverageSearchCandidate("Edificio Prueba, "+selectedAddress,[{formattedAddress:"Different address"},candidate]),candidate);
    assert.throws(()=>selectCoverageSearchCandidate("Av. Prueba 5",[candidate,{formattedAddress:"Av. Prueba 520"}]),{code:"COVERAGE_UNRESOLVED"},"prefixes are not identities");
    assert.throws(()=>selectCoverageSearchCandidate(selectedAddress,[candidate,{...candidate}]),{code:"COVERAGE_UNRESOLVED"},"multiple exact matches remain ambiguous");
    const ok=await checkServiceCoverage({fromAddress:"Inside address",toBranchId:"covered-branch"},db,{requireBoth:true});
    assert.equal(ok.from?.cityId,"coverage-a");
    const before=calls;
    await checkServiceCoverage({fromAddress:"Inside address",toBranchId:"covered-branch"});
    assert.equal(calls,before,"resolution cache bounded success reuse");
    const forged=await request("/api/coverage/check","POST",{fromPlaceId:"outside-place",lat:1,lng:1,eligible:true,toBranchId:"covered-branch"});
    assert.equal(forged.status,422);assert.equal(forged.body.code,"COVERAGE_OUTSIDE");
    assert.equal(forged.body.from.point.lat,4);
    const unavailable=await checkServiceCoverage({fromAddress:"Provider fails"});
    assert.equal(unavailable.ok,true);
    assert.equal("reviewRequired" in unavailable && unavailable.reviewRequired,true);
    assert.equal(unavailable.from,undefined,"unverified is not covered");
    await assert.rejects(checkServiceCoverage({fromAddress:"Provider fails"},db,{force:true}),{code:"COVERAGE_PROVIDER_UNAVAILABLE"});
    await assert.rejects(checkServiceCoverage({fromBranchId:"uncovered-branch"}),{code:"COVERAGE_OUTSIDE"});
    await assert.rejects(checkServiceCoverage({fromAddress:"Provider fails",toBranchId:"uncovered-branch"}),{code:"COVERAGE_OUTSIDE"},
      "a provider failure cannot hide an independently resolved outside branch ID");
    const catalog=await coveredBranches(await loadCoverageState());
    assert.deepEqual(catalog.map(b=>b.id),["covered-branch"]);
    assert.deepEqual((await coveredQuoteBranches(db,{fromAddress:"Provider fails"})).map(b=>b.id),["covered-branch"],
      "unresolved city context does not expose known outside warehouses");
    await assert.rejects(resolveQuoteEligibility({fromAddress:"Inside address",toAddress:"Forged inside label",toBranchId:"uncovered-branch",isPartial:true}),
      (e:any)=>e instanceof QuoteEligibilityError&&e.code==="COVERAGE_OUTSIDE","direct branch ID cannot bypass polygons");
    // An inactive second city can be prepared; activation is reviewed separately.
    const secondEndpoint="/api/admin/cities/coverage-b/coverage";
    let revision=(await loadCoverageState()).revision;
    const overlap=await request(secondEndpoint+"/preview","POST",{expectedRevision:revision,geometry:square(1,1)});
    assert.equal(overlap.status,422);
    const badSave=await request(endpoint,"PUT",{expectedRevision:revision,geometry:{type:"Polygon",coordinates:[]}});
    assert.equal(badSave.status,422);
    assert.equal((await loadCoverageState()).revision,revision);
    const bSaved=await request(secondEndpoint,"PUT",{expectedRevision:revision,geometry:square(5,5)});
    assert.equal(bSaved.status,200);revision=bSaved.body.revision;
    assert.equal((await request(secondEndpoint+"/publish","POST",{expectedRevision:revision,expectedDraftVersion:1})).status,200);
    await db.insert(ustorageBranches).values({...base,id:"other-city-branch",externalId:"other-city-branch",googlePlaceId:"other-city-place",
      lat:"6",lng:"6",address:"Other city branch",catalogStatus:"official",isActive:true});
    await storage.updateCity("coverage-b",{isActive:true});
    const intercity=await request("/api/coverage/check","POST",{fromAddress:"Inside address",toAddress:"Other city"});
    assert.equal(intercity.status,422);assert.equal(intercity.body.code,"COVERAGE_INTERCITY_DISABLED");
    assert.equal(intercity.body.from.cityId,"coverage-a");assert.equal(intercity.body.to.cityId,"coverage-b");
    assert.deepEqual((await coveredBranches(await loadCoverageState(),db,{fromAddress:"Inside address"})).map(b=>b.id),["covered-branch"]);
    revision=(await loadCoverageState()).revision;
    assert.equal((await request("/api/admin/cities/coverage-policy","PATCH",{expectedRevision:revision,allowIntercity:true})).status,200);
    assert.equal((await checkServiceCoverage({fromAddress:"Inside address",toAddress:"Other city"})).ok,true);
    await assert.rejects(checkServiceCoverage({fromAddress:"Outside address",toAddress:"Other city"}),{code:"COVERAGE_OUTSIDE"});
    const disableIntercity=await loadCoverageState();disableIntercity.allowIntercity=false;
    await db.transaction(tx=>saveCoverageState(disableIntercity,tx));
    await assert.rejects(resolveQuoteEligibility({fromAddress:"Outside address",toAddress:"Covered branch",toBranchId:"covered-branch",isPartial:true}),
      (e:any)=>e instanceof QuoteEligibilityError&&e.code==="COVERAGE_OUTSIDE");
    const historical=await storage.createQuote({fromAddress:"Inside address",toAddress:"Covered branch",toBranchId:"covered-branch",homeSize:"medium"});
    const editable=await storage.createQuote({fromAddress:"Inside address",toAddress:"Covered branch",toBranchId:"covered-branch",homeSize:"medium",isPartial:true});
    const original=historical.storageBranchSnapshot;
    // A valid, non-overlapping current revision excludes the previously valid endpoints.
    const changed=await loadCoverageState();changed.areas["coverage-a"].published=square(2.5,0);changed.revision++;
    await db.transaction(tx=>saveCoverageState(changed,tx));
    await assert.rejects(storage.updateQuote(editable.id,{isPartial:false}),(e:any)=>e.code==="COVERAGE_OUTSIDE","existing draft completion reads the current publication");
    await assert.rejects(storage.updateQuote(editable.id,{fromAddress:"Inside address"}),(e:any)=>e.code==="COVERAGE_OUTSIDE","editing existing addresses rechecks the boundary");
    await assert.rejects(db.transaction(tx=>revalidateQuoteCoverage(historical,tx)),{code:"COVERAGE_OUTSIDE"},"new finalization cannot reuse old eligibility evidence");
    assert.equal((await storage.getQuote(editable.id))?.isPartial,true,"denial preserves the existing editable quote");
    // Published removal doesn't mutate any quote, and unrelated updates do not revalidate history.
    const s=await loadCoverageState();s.areas["coverage-a"].published=square(5,5);s.revision++;
    await db.transaction(tx=>saveCoverageState(s,tx));
    assert.deepEqual((await storage.getQuote(historical.id))?.storageBranchSnapshot,original);
    await storage.updateQuote(historical.id,{clientNotes:"Historical notes remain editable"});
    // Optional coverage must not block capture when configuration is incomplete.
    const missing=await loadCoverageState();missing.areas={};
    await db.transaction(tx=>saveCoverageState(missing,tx));
    assert.equal((await checkServiceCoverage({fromAddress:"Inside address"})).ok,true);
    assert.equal((await request("/api/coverage/check","POST",{fromAddress:"Inside address"})).status,200);
    assert((await coveredQuoteBranches()).some(b=>b.id==="covered-branch"),"catalog remains available without polygons");
    await assert.rejects(checkServiceCoverage({fromAddress:"Inside address"},db,{force:true}),{code:"COVERAGE_SETUP_UNAVAILABLE"});
    // Recover an actual SQL failure inside an existing quote transaction.
    await db.transaction(async tx=>{
      const failingReader={transaction:(work:(reader:any)=>Promise<unknown>)=>tx.transaction(inner=>work({
        execute:()=>inner.execute(sql`SELECT coverage_missing_test_column FROM city_service_coverage`),
      }))};
      const result=await checkServiceCoverage({fromAddress:"Inside address"},failingReader);
      assert.equal(result.ok,true);
      assert.equal("reviewRequired" in result && result.reviewRequired,true);
      await tx.execute(sql`SELECT 1`);
    });
    // Concurrent publication waits for a locked validation/persistence transaction.
    let release!:()=>void;const hold=new Promise<void>(r=>release=r);
    let acquired!:()=>void;const acquiredPromise=new Promise<void>(r=>acquired=r);
    const transaction=db.transaction(async tx=>{await loadCoverageState(tx,true);acquired();await hold;});
    await acquiredPromise;let secondAcquired=false;
    const second=db.transaction(async tx=>{await loadCoverageState(tx,true);secondAcquired=true;});
    await new Promise(r=>setTimeout(r,50));assert.equal(secondAcquired,false);
    release();await Promise.all([transaction,second]);assert.equal(secondAcquired,true);
  } finally {
    mock.restoreAll();await new Promise<void>(r=>server.close(()=>r()));await pool.end();
  }
});
