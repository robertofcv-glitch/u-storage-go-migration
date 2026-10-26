import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { clerkClient } from "@clerk/express";
import { db, pool } from "./db";
import { freshLaunchState, users, quotes, platformRoles, platformRoleModules } from "@shared/schema";
import { setupAuth, isAuthenticated } from "./clerkAuth";
import { requireAdmin } from "./authMiddleware";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { storage } from "./storage";
import { eq } from "drizzle-orm";

// Real app bridge and authorization, controlled provider assertions only.
test("fresh verified cookie journeys: denied escalation, onboarding, revoked sessions and root APIs", async () => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_preference_session_secret";
  await db.insert(freshLaunchState).values({key:"setup-imported",manifestDigest:"synthetic"});
  const [role] = await db.select().from(platformRoles).where(eq(platformRoles.slug,"super_admin"));
  assert.ok(role,"reviewed fixture definition required");
  await db.insert(platformRoleModules).values({roleId:role.id,moduleKey:"*"}).onConflictDoNothing();
  const identities = new Map([
    ["unverified",{email:INITIAL_ADMIN_EMAIL,verified:false}],
    ["client",{email:"ordinary@example.test",verified:true}],
    ["lookalike",{email:"moof+root@u-storagelogistics.com",verified:true}],
    ["root",{email:INITIAL_ADMIN_EMAIL,verified:true}],
  ]);
  let revoked = false;
  mock.method(clerkClient.sessions,"getSession",async(sid:string)=>({status:revoked?"revoked":"active",userId:sid}));
  mock.method(clerkClient.users,"getUser",async(subject:string)=>{
    const identity=identities.get(subject)!;
    return {id:subject,passwordEnabled:true,primaryEmailAddressId:"primary",emailAddresses:[{
      id:"primary",emailAddress:identity.email,verification:{status:identity.verified?"verified":"unverified"},
    }]};
  });
  const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{
    const subject=/fixture_provider=(\w+)/.exec(req.headers.cookie||"")?.[1];
    (req as any).auth=Object.assign(()=>({tokenType:"session_token",userId:subject||null,sessionId:subject||null}),
      {[Symbol.for("@clerk/express.auth")]:true});
    next();
  });
  await setupAuth(app);
  app.get("/api/my-quotes",isAuthenticated,async(req,res)=>res.json(await storage.getQuotesByUser((req as any).clerkLocalUserId)));
  app.get("/api/root/users",isAuthenticated,requireAdmin,async(_req,res)=>res.json((await db.select().from(users)).map(u=>({id:u.id}))));
  const server=app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  const address=server.address();
  assert.ok(address && typeof address!=="string");
  const url=`http://127.0.0.1:${address.port}`;
  const request=(subject:string,path:string,method="GET",body?:unknown)=>fetch(url+path,{
    method,headers:{cookie:`fixture_provider=${subject}`,"content-type":"application/json"},
    ...(body?{body:JSON.stringify(body)}:{}),
  });
  try {
    assert.equal((await request("unverified","/api/impersonate/current")).status,403);
    assert.equal((await db.select().from(users)).length,0);
    const ordinary=await request("client","/api/impersonate/current");
    assert.equal(ordinary.status,200);
    const ordinaryData=await ordinary.json();
    assert.equal(ordinaryData.user.password,undefined);
    assert.equal((await request("client","/api/root/users")).status,403);
    assert.deepEqual(await (await request("client","/api/my-quotes")).json(),[]);
    assert.equal((await request("lookalike","/api/root/users")).status,403);
    const onboarding=await request("client","/api/auth/partner-register","POST",{
      email:INITIAL_ADMIN_EMAIL,verified:true,role:"super_admin",userId:"root",
      requestId: "synthetic-onboarding-0001",
      profile:{companyName:"Synthetic new partner",description:"New profile",fleetSize:2,crewSize:3,
        serviceAreas:["Mexico City"],contactPhone:"fixture-phone",businessEmail:"office@example.test",
        partnerStatus:"active",isInternal:true,userId:"root",onboardingComplete:true},
    });
    assert.equal(onboarding.status,200);
    const partner=await onboarding.json();
    assert.equal(partner.company.ownerUserId,ordinaryData.user.id);
    const profile = await storage.getMoverProfileById(partner.companyId);
    assert.equal(profile?.partnerStatus,"pending");
    assert.equal(profile?.description,"New profile");
    assert.equal(profile?.fleetSize,2);
    assert.equal(await storage.hasRole(ordinaryData.user.id, "mover"), false);
    assert.equal((await request("client","/api/root/users")).status,403);
    assert.equal((await request("root","/api/root/users")).status,200);
    const rootIdentity = await (await request("root","/api/impersonate/current")).json();
    assert.ok(rootIdentity.user.roles.some((role: any) => role.role === "mover" && role.isActive));
    assert.ok(rootIdentity.user.roles.some((role: any) => role.role === "admin" && role.isActive));
    assert.ok(rootIdentity.user.roles.some((role: any) => role.role === "super_admin" && role.isActive));
    assert.deepEqual(rootIdentity.user.effectivePermissions, ["*"]);
    assert.equal((await request("root","/api/impersonate/client","POST")).status,403);
    for (const path of ["/api/auth/register","/api/auth/email-login","/api/auth/forgot-password","/api/auth/reset-password"]) {
      assert.equal((await request("client",path,"POST",{email:INITIAL_ADMIN_EMAIL,password:"old",role:"admin"})).status,410);
    }
    revoked=true;
    assert.equal((await request("client","/api/my-quotes")).status,401);
    assert.equal((await db.select().from(quotes)).length,0);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));mock.restoreAll();}
});
test.after(async()=>{await pool.end();});
