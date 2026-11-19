import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";

test("synthetic signed-in payment tabs/create/detail, disabled CFDI and public dry/pending/expired checkout on bilingual mobile/desktop", {timeout:180000}, async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"toku-browser-")), app=express(),server=createServer(app);
  const vite=await(await import("vite")).createServer({cacheDir:path.join(directory,"vite"),
    resolve:{alias:[{find:/^@clerk\/react$/,replacement:path.resolve("server/testSupport/clerkBrowserFixture.tsx")}]},
    server:{middlewareMode:true,hmr:false},appType:"custom"});
  app.get(["/__toku","/pay/toku/:token"],async(req,res)=>res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/tokuBrowser.tsx")}"></script></body></html>`)));
  app.use(vite.middlewares);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const browser=await chromium.launch({executablePath:execFileSync("which",["chromium"],{encoding:"utf8"}).trim(),args:["--no-sandbox"]});
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  // Cold isolated Vite dependency optimization has a separate startup budget.
  // Keep every interaction/assertion at 15s; do not weaken behavior checks.
  page.setDefaultNavigationTimeout(60_000);
  const base="http://127.0.0.1:"+(server.address() as any).port;
  let status="simulation_pending", created:any=null, external=0, registration:any=null, canPay=false;
  const errors:string[]=[];
  const pendingRequests=new Set<string>();
  page.on("request",request=>pendingRequests.add(new URL(request.url()).pathname));
  page.on("requestfinished",request=>pendingRequests.delete(new URL(request.url()).pathname));
  page.on("requestfailed",request=>pendingRequests.delete(new URL(request.url()).pathname));
  const link=()=>({id:"synthetic-link",customerName:"Synthetic customer",customerEmail:"synthetic@example.test",concept:"Synthetic move",amount:"100.00",currency:"MXN",
    status:"simulation_pending",dryRun:true,expiresAt:"2026-12-20T18:00:00Z",createdAt:"2026-10-15T18:00:00Z",delivery:"copy",deliveryStatus:"suppressed",fiscal:{}});
  page.on("pageerror",e=>errors.push(e.message));
  await page.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==base){external++;return route.abort();}
    if(u.pathname==="/__fixture/provider-session")return route.fulfill({json:{isLoaded:true,isSignedIn:true,sessionId:"synthetic-session"}});
    if(u.pathname==="/api/impersonate/current")return route.fulfill({json:{user:{id:"fixture",roles:[{role:"admin"}],activePlatformRole:"super_admin",effectivePermissions:["*"]},isImpersonated:false}});
    if(u.pathname==="/api/admin/toku/config")return route.fulfill({json:{dryRun:true,blockedReason:"migration",methods:[],deliveryChannels:["copy"],cfdiEnabled:false}});
    if(u.pathname==="/api/admin/toku/setup")return route.fulfill({json:{prerequisites:{apiKey:true,accountId:true,webhookRegistered:!!registration,webhookSecret:true,migrationOff:true,outboundApproved:true},blockedReason:null,webhookUrl:"https://app.example.test/api/webhooks/toku",registrationState:registration?"registered":"not_registered",accountId:"synthetic-account"}});
    if(u.pathname==="/api/admin/toku/webhook-registration"&&route.request().method()==="POST"){registration=route.request().postDataJSON();return route.fulfill({json:{registered:true,endpointId:"synthetic-endpoint",webhookUrl:"https://app.example.test/api/webhooks/toku",secret:"synthetic-one-time-secret"}});}
    if(u.pathname==="/api/admin/toku/overview")return route.fulfill({json:{gross:"100.00",refunds:"0.00",chargebacks:"0.00",net:"100.00",averageTicket:"100.00",paidLinks:1,pendingLinks:0,expiredLinks:0,attempts:1,approvalRate:1,failureRate:0,series:[{date:"2026-10-15",amount:"100.00"}],methods:[{method:"card",amount:"100.00",count:1}],failedReasons:[]}});
    if(u.pathname==="/api/admin/toku/events")return route.fulfill({json:{items:[],reconciliation:[]}});
    if(u.pathname==="/api/admin/toku/links" && route.request().method()==="POST"){created=route.request().postDataJSON();return route.fulfill({status:201,json:link()});}
    if(u.pathname==="/api/admin/toku/links")return route.fulfill({json:{items:[link()],total:1}});
    if(u.pathname==="/api/admin/toku/links/synthetic-link")return route.fulfill({json:{link:link(),transactions:[],refunds:[],documents:[],operations:[]}});
    if(u.pathname==="/api/admin/toku/transactions"||u.pathname==="/api/admin/toku/refunds")return route.fulfill({json:{items:[],total:0}});
     if(u.pathname.startsWith("/api/public/toku/")&&u.pathname.endsWith("/hosted"))return route.fulfill({status:302,headers:{location:`/pay/toku/${"A".repeat(43)}?result=success`}});
     if(u.pathname.startsWith("/api/public/toku/"))return route.fulfill({json:{concept:"Synthetic move",amount:"100.00",currency:"MXN",status,dryRun:status==="simulation_pending",canPay}});
    return route.continue();
  });
  try{
    await mkdir("generated-artifacts/toku",{recursive:true});
    for(const lang of ["en","es"]){
      for(const width of [1280,390]){
        await page.setViewportSize({width,height:900});
        await page.goto(base+"/__toku?lang="+lang);
        await page.getByRole("tab",{name:lang==="es"?"Resumen":"Overview",exact:true}).waitFor();
         await page.getByText(lang==="es"?"Configuración de cobros reales":"Live payment setup",{exact:true}).waitFor();
        await page.getByText(lang==="es"?"Cobros brutos":"Gross receipts",{exact:true}).first().waitFor();
        const emit=page.getByRole("button",{name:lang==="es"?"Emitir CFDI":"Emit CFDI",exact:true});
        assert.equal(await emit.isDisabled(),true);
        await page.getByRole("tab",{name:lang==="es"?"Enlaces de pago":"Payment links",exact:true}).click();
        await page.getByText("Synthetic customer",{exact:true}).waitFor();
        await page.getByRole("button",{name:lang==="es"?"Ver detalles":"View details"}).first().click();
        await page.getByRole("heading",{name:lang==="es"?"Detalles del enlace":"Payment link details",exact:true}).waitFor();
        await page.keyboard.press("Escape");
        for(const tab of lang==="es"?["Transacciones","Reembolsos"]:["Transactions","Refunds"])await page.getByRole("tab",{name:tab,exact:true}).click();
        await page.screenshot({path:`generated-artifacts/toku/admin-${lang}-${width}.jpg`,fullPage:true});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"No document-wide horizontal overflow");
      }
    }
    await page.goto(base+"/__toku?lang=en");
    await page.getByRole("button",{name:"Register webhook",exact:true}).click();
    await page.getByRole("dialog").getByRole("heading",{name:"Register Toku webhook?",exact:true}).waitFor();
    assert.equal(registration,null,"registration waits for affirmative confirmation");
    await page.getByLabel("I confirm this provider registration is intended.").check();
    await page.getByRole("dialog").getByRole("button",{name:"Register with Toku",exact:true}).click();
    await page.getByText("synthetic-one-time-secret",{exact:true}).waitFor();
    assert.deepEqual(registration,{confirmed:true});
    await page.getByRole("button",{name:"Done",exact:true}).click();
    assert.equal(await page.getByText("synthetic-one-time-secret",{exact:true}).count(),0,"one-time secret clears on dismissal");
    await page.getByRole("button",{name:"Create payment link",exact:true}).click();
    const dialog=page.getByRole("dialog");
    assert.equal(await dialog.locator('option[value="sms"]').count(),0);
    assert.equal(await dialog.locator('option[value="whatsapp"]').count(),0);
    await dialog.locator("#toku-customer").fill("Synthetic created");
    await dialog.getByLabel("Email",{exact:true}).fill("created@example.test");
    await dialog.locator("#toku-amount").fill("150.00");
    await dialog.locator("#toku-concept").fill("Synthetic create");
    await dialog.locator('input[type="datetime-local"]').fill("2026-12-20T12:00");
    await dialog.getByRole("button",{name:"Create link",exact:true}).click();
    await page.getByRole("heading",{name:"Payment link details",exact:true}).waitFor();
    assert.equal(created.amount,"150.00");assert.equal(created.delivery,"copy");
    for(const s of ["simulation_pending","completed","expired"]){
      status=s;
      await page.goto(base+"/pay/toku/"+"A".repeat(43)+"?lang=en");
      await page.getByText("Synthetic move",{exact:true}).waitFor();
      assert.equal(await page.locator('script[src*="toku-embedded"]').count(),0);
      assert.equal(await page.getByRole("button",{name:"Continue to secure payment",exact:true}).count(),0);
      if(s==="completed")assert.equal(await page.getByText("Payment confirmed",{exact:true}).count(),0);
      await page.screenshot({path:`generated-artifacts/toku/public-${s}.jpg`,fullPage:true});
    }
    status="open";canPay=true;
    await page.goto(base+"/pay/toku/"+"A".repeat(43)+"?lang=en");
    await page.getByText("You returned from hosted checkout.",{exact:false}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("result"),"success","payable initial visit redirects to hosted checkout");
    await page.getByRole("button",{name:"Continue to secure payment",exact:true}).click();
    await page.getByText("You returned from hosted checkout.",{exact:false}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("result"),"success");
    assert.equal(await page.getByText("Payment confirmed",{exact:true}).count(),0,"URL return parameters never imply payment success");
    assert.equal(await page.locator('script[src*="toku-embedded"]').count(),0);
    assert.equal(external,0,"No third-party script or Toku transport");
    assert.deepEqual(errors,[]);
  }catch(error){
    console.error("Synthetic Toku browser failure",{
      pendingPaths:[...pendingRequests],pageErrors:errors,
      readyState:await page.evaluate(()=>document.readyState).catch(()=>"unavailable"),
      visibleText:(await page.locator("body").innerText().catch(()=>"unavailable")).slice(0,500),
    });
    throw error;
  }finally{await browser.close();await vite.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(directory,{recursive:true,force:true});}
});
