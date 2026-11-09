import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

test("unified Movers links, canonical editor, isolated tabs and retired drafts work in ES/EN and mobile", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mover-workspace-browser-"));
  const app = express(), server = createServer(app);
  const { createServer: createVite } = await import("vite");
  const mocks: Record<string, string> = {
    "@/hooks/useAuth": `import {useSyncExternalStore} from "react";
      let role="operations";const listeners=new Set();
      let state={sessionId:"synthetic-session",data:{user:{id:"synthetic-operator",activePlatformRole:role,effectivePermissions:["module:companies","action:companies:manage","module:quotes","capability:movers:lifecycle_manage"]},isImpersonated:false}};
      window.setMoverTestScope=()=>{role=role==="operations"?"super_admin":"operations";state={...state,data:{...state.data,user:{...state.data.user,activePlatformRole:role}}};listeners.forEach(fn=>fn())};
      export function useCurrentIdentity(){return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state)}`,
    "@/components/mover/PartnerFleetManager": `export const PartnerFleetManager=({operationsView})=><p>Scoped vehicles: {operationsView.company.companyName}</p>`,
    "@/pages/mover/MoverDrivers": `export default ({operationsView})=><p>Scoped personnel: {operationsView.company.companyName}</p>`,
    "@/pages/mover/MoverCalendar": `export default ({operationsView})=><p>Scoped calendar: {operationsView.company.companyName}</p>`,
  };
  const vite = await createVite({ configFile: false, root: path.resolve("client"),
    plugins: [{ name: "mover-workspace-fixtures", enforce: "pre",
      resolveId(source) {
        const key = Object.keys(mocks).find(name => source === name ||
          [name.slice(1), `${name.slice(1)}.ts`, `${name.slice(1)}.tsx`].some(suffix => source.endsWith(suffix)));
        if (key) return `\0${key}.tsx`;
      },
      async load(id) {
        if (!id.startsWith("\0") || !mocks[id.slice(1, -4)]) return;
        const { transformWithEsbuild } = await import("vite");
        return (await transformWithEsbuild(mocks[id.slice(1, -4)], "fixture.tsx", { loader: "tsx", jsx: "automatic" })).code;
      },
    }, react(), tailwindcss()], css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": path.resolve("client/src"), "@shared": path.resolve("shared") } },
    cacheDir: path.join(directory, "cache"), server: { middlewareMode: true, hmr: { server } }, appType: "custom",
  });
  app.use(async (req, res, next) => {
    if (!req.headers.accept?.includes("text/html")) return next();
    res.type("html").send(await vite.transformIndexHtml(req.originalUrl,
      `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@fs/${path.resolve("server/testSupport/moverWorkspaceBrowser.tsx")}"></script></body></html>`));
  });
  app.use(vite.middlewares);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, args: ["--no-sandbox"] });
  let releaseHeldRead: (() => void) | undefined;
  try {
    for (const lang of ["en", "es"]) for (const width of [1280, 390]) {
      const es = lang === "es", page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(15000);
      // Cold Vite compilation is distinct from the interaction timeout.
      page.setDefaultNavigationTimeout(45000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const partners = [
        { id: "a", companyName: "Synthetic Mover A", partnerStatus: "pending", lifecycle: "applied", companyId: "general-a" },
        { id: "b", companyName: "Synthetic Mover B", partnerStatus: "active", lifecycle: "active", companyId: "general-b" },
      ].map(row => ({ ...row, serviceAreas: ["CDMX"], isInternal: false, companyActive: true,
        createdAt: "2026-10-01", stageChangedAt: "2026-10-10", participationAvailable: true,
        participation: { reviewed: false, enabled: false, directAllocation: false, bidding: false, version: 0 } }));
      const profiles = Object.fromEntries(partners.map(row => [row.id, {
        companyName: row.companyName, description: null, operatingTimezone: null,
        serviceAreas: ["CDMX"], serviceCapabilities: null, travelBufferMinutes: null, turnaroundBufferMinutes: null,
      }]));
      let lifecycleVersion = 0;
      let activationFailure: boolean | "partial" = false;
      let optionalUnavailable = false, profileDenied = false, pendingRead: (() => void) | undefined;
      let holdNext = false, readStarted: (() => void) | undefined, writes = 0;
      let resourceDenied = false, resourceSaveFails = false, resourceUnavailable = false, resourceVersion = 0;
      const resources: Record<string, Record<string, any[]>> = {
        a: { personnel: [], fleet: [] }, b: { personnel: [], fleet: [] },
      };
      await page.route("**/api/**", async route => {
        const url = new URL(route.request().url()), method = route.request().method();
        const root = "/api/admin/operations/partners";
        if (url.pathname === "/api/admin/document-types" || url.pathname === "/api/admin/partner-documents") return route.fulfill({ json: [] });
        if (url.pathname === root) return route.fulfill({ json: { partners } });
        if (url.pathname.startsWith(root + "/legacy")) return route.fulfill({ json: { id: "a" } });
        const [id, feature] = url.pathname.slice(root.length + 1).split("/");
        const partner = partners.find(row => row.id === id);
        if (!partner) return route.fulfill({ status: 404, json: {} });
        if (feature === "resources") {
          const [, , kind, resourceId, action] = url.pathname.slice(root.length + 1).split("/");
          if (kind === "capabilities") return route.fulfill({ json: { canManage: !resourceDenied } });
          if (kind === "truck-types") return route.fulfill({ json: [{ id: "truck", name: "Synthetic truck", nameEs: "Camión sintético", capacityKg: 1500, capacityM3: "15", isActive: true }] });
          if (!["fleet", "personnel"].includes(kind)) return route.fulfill({ status: 404, json: {} });
          if (resourceUnavailable) return route.fulfill({ status: 503, json: { message: "Synthetic setup unavailable" } });
          if (action === "context") return route.fulfill({ json: {
            documents: { available: true, requirements: [{ id: "license", nameEn: "License evidence", nameEs: "Evidencia de licencia", status: "missing" }] },
            history: { available: true, jobs: [{ id: "synthetic-job", status: "accepted", startsAt: "2040-06-04T14:00Z", endsAt: "2040-06-04T18:00Z" }], allocations: [] },
          } });
          if (method === "GET") return route.fulfill({ json: resources[id][kind] });
          if (resourceSaveFails) return route.fulfill({ status: 409, json: { message: "Concurrent resource update / Cambio concurrente" } });
          const body = route.request().postDataJSON();
          assert.equal(body.expectedCompanyId, id, "use Mover identity, not generalized company");
          assert.equal(Object.hasOwn(body, "memberUserId"), false);
          if (method === "POST") {
            const row = { id: `${kind}-${id}`, ...body, identityKind: "individual", linkedAccount: { id: "account", fullName: "Linked account", email: "linked@example.test" }, retiredIdentity: false,
              updatedAt: `2040-01-01T00:00:${String(++resourceVersion).padStart(2, "0")}.000Z` };
            resources[id][kind].push(row);
            return route.fulfill({ status: 201, json: row });
          }
          const row = resources[id][kind].find(row => row.id === resourceId);
          assert.equal(body.expectedUpdatedAt, row.updatedAt);
          Object.assign(row, body, { updatedAt: `2040-01-01T00:00:${String(++resourceVersion).padStart(2, "0")}.000Z` });
          return route.fulfill({ json: row });
        }
        if (feature === "lifecycle") {
          const activation = () => ({ enabled: partner.partnerStatus === "active",
            bypassed: profiles[id].operatingToolsOverride === true, available: true,
            updatedAt: profiles[id].updatedAt || "2026-11-03T00:00:00.000Z" });
          if (method === "POST") {
            if (activationFailure === true) return route.fulfill({ status: 403, json: {
              code: "PLATFORM_ROLE_DENIED", message: "This workspace role cannot access this module",
            } });
            if (activationFailure === "partial") return route.fulfill({ json: {
              activation: { enabled: true, bypassed: false, available: true, updatedAt: activation().updatedAt },
              version: lifecycleVersion,
            } });
            const body = route.request().postDataJSON();
            assert.equal(body.expectedVersion, lifecycleVersion);
            assert.equal(body.bypassRequirements, true);
            assert.ok(["activate", "deactivate"].includes(body.action));
            assert.equal(body.expectedUpdatedAt, activation().updatedAt);
            assert.ok(body.reason.trim());
            lifecycleVersion++;
            const enabled = body.action === "activate";
            profiles[id].operatingToolsOverride = enabled;
            profiles[id].updatedAt = new Date().toISOString();
            partner.partnerStatus = enabled ? "active" : "inactive"; partner.lifecycle = enabled ? "active" : "deactivated";
            return route.fulfill({ json: { lifecycle: partner.lifecycle, version: lifecycleVersion, activation: activation() } });
          }
          return route.fulfill({ json: { history: { available: true, commandsAvailable: true, version: lifecycleVersion }, activation: activation(),
            capabilities: { canActivate: true, canDeactivate: true, code: "ALLOWED" } } });
        }
        if (feature === "profile") {
          if (profileDenied) return route.fulfill({ status: 403, json: {} });
          if (method === "PATCH") {
            writes++;
            const data = route.request().postDataJSON();
            assert.equal(Object.hasOwn(data, "userId"), false);
            assert.equal(Object.hasOwn(data, "ownerUserId"), false);
            Object.assign(profiles[id], data);
            partner.companyName = profiles[id].companyName;
          }
          if (holdNext && id === "a") {
            holdNext = false; readStarted?.();
            await new Promise<void>(resolve => { pendingRead = resolve; releaseHeldRead = resolve; });
          }
          return route.fulfill({ json: { profile: profiles[id], companyId: partner.companyId, unavailableFields: ["operatingTimezone"],
            owner: { id: `owner-${id}`, fullName: `Synthetic owner ${id}`, email: `owner-${id}@example.test` } } }).catch(() => {});
        }
        if (feature === "work") return route.fulfill({ json: {
          companyId: id, counts: { bidding: 0, direct: 0, upcoming: 1, in_progress: 0, history: 0 },
          facts: { invitations: 0, selectedCommitments: 0, acceptedCommitments: 0, paidBookings: 0, acceptedAssignments: 1 },
          eligibility: { directAllocation: true, bidding: false, issues: [] }, impact: [],
          items: [{ id: "assignment", kind: "assignment", quoteId: "synthetic-quote", folio: "synthetic-quote",
            group: "upcoming", status: "accepted", method: null, selected: false, sourcingAccepted: false,
            paidBooking: false, assignmentStatus: "accepted", issue: null, resolution: "operations_review",
            href: "/admin/dashboard/quotes/synthetic-quote" }],
        } });
        if (feature === "quality") return route.fulfill({ json: {
          companyId: id, canWrite: false, incidentsAvailable: true, incidents: [], assignees: [],
          resources: { services: [], vehicles: [], personnel: [] },
          window: { from: "2026-07-01T00:00:00Z", to: "2026-10-01T00:00:00Z", basis: "Synthetic scheduled-end cohort" },
          indicators: [{ key: "recorded_completion", numerator: null, denominator: 0,
            definition: "Source-linked completion evidence only", coverage: "No observed service evidence; performance unknown" }],
          activity: [], sources: [],
        } });
        if (feature === "activity") return route.fulfill({ json: {
          companyId: id, sources: [{ source: "lifecycle", available: true }],
          activity: [{ id: "lifecycle:review", source: "lifecycle", sourceId: "review", action: "start_review",
            actorId: "staff-reviewer", recordedAt: "2026-10-01T10:00:00Z", reason: "Recorded review decision",
            href: `${root}/${id}/activity/lifecycle/review` }],
        } });
        if (feature === "readiness" || feature === "commitments") {
          if (optionalUnavailable) return route.fulfill({ status: 503, json: {} });
          return route.fulfill({ json: feature === "commitments" ? { bids: [], assignments: [{ id: "assignment", quoteId: "synthetic-quote", status: "accepted" }], services: [] }
            : { dimensions: { companyApproval: { state: "ready", reasons: [] }, jobFit: { state: "unknown", reasons: [] } },
              dispatchable: false, resources: { available: true, activeVehicles: 2, activeStaff: 3 },
              history: { available: true, events: [], legacyHistory: [] } } });
        }
        if (feature === "participation") {
          const body = route.request().postDataJSON();
          assert.equal(Object.hasOwn(body, "reviewed"), false, "strict participation command");
          partner.participation = { ...body, reviewed: true, version: body.version + 1 };
          return route.fulfill({ json: partner });
        }
        return route.fulfill({ json: { partner, legacyProfileAccess: false } });
      });
      const path = "/admin/dashboard/partners";
      await page.goto(`${base}${path}?lang=${lang}&lifecycle=applied`);
      await page.getByRole("table").waitFor();
      assert.equal(await page.getByText("Synthetic Mover B", { exact: true }).count(), 0);
      const search = page.getByRole("textbox", { name: es ? "Buscar empresa, zona o responsable" : "Search company, area or owner" });
      await search.fill("CDMX");
      await page.getByRole("link", { name: /Synthetic Mover A/ }).first().click();
      let shell = await page.getByTestId("persistent-shell").elementHandle();
      assert.equal(new URL(page.url()).searchParams.get("q"), "CDMX");
      const activation = page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true });
      console.info(`Checking partner activation: ${lang}, ${width}px`);
       activationFailure = "partial";
       await activation.click();
       await page.getByRole("alert").filter({ hasText: es ? "configuración técnica de activación" : "Technical activation setup" }).waitFor();
       assert.equal(await activation.isChecked(), false, "a partial activation response never claims success");
       assert.equal(partners[0].partnerStatus, "pending");
       activationFailure = false;
      await activation.click();
      await page.getByText(es ? "Partner activado. Su equipo autorizado puede utilizar las herramientas operativas." : "Partner activated. Its authorized team can use operating tools.", { exact: true }).waitFor();
      assert.equal(partners[0].partnerStatus, "active", "activation uses the existing partner lifecycle");
      assert.equal(profiles.a.operatingToolsOverride, true);
      await activation.click();
      await page.getByText(es ? "Partner desactivado. Se mantienen los registros y compromisos existentes." : "Partner deactivated. Existing records and commitments are retained.", { exact: true }).waitFor();
      assert.equal(partners[0].partnerStatus, "inactive");
      await activation.click();
      await page.getByText(es ? "Partner activado. Su equipo autorizado puede utilizar las herramientas operativas." : "Partner activated. Its authorized team can use operating tools.", { exact: true }).waitFor();
      assert.equal(partners[0].lifecycle, "active");
      await page.reload();
      await page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true, checked: true }).waitFor();
      assert.equal(await page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true }).isChecked(), true);
      activationFailure = true;
      await page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: es ? "Tu rol actual no permite esta acción" : "Your current role cannot perform this action" }).waitFor();
      assert.equal(await page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true }).isChecked(), true);
      assert.equal(partners[0].partnerStatus, "active", "a denied save must not show or persist success");
      assert.equal(profiles.a.operatingToolsOverride, true);
      activationFailure = false;
      await page.reload();
      await page.getByRole("switch", { name: es ? "Activar partner" : "Activate partner", exact: true, checked: true }).waitFor();
      shell = await page.getByTestId("persistent-shell").elementHandle();
      console.info(`Partner activation confirmed: ${lang}, ${width}px`);
      await page.getByRole("switch", { name: es ? "Elegible para nuevas oportunidades" : "Eligible for new opportunities" }).check();
      await page.getByRole("button", { name: es ? "Guardar configuración" : "Save configuration", exact: true }).click();
      await page.getByRole("status").filter({ hasText: es ? "Configuración guardada" : "Configuration saved" }).waitFor();
      await page.getByRole("link", { name: es ? "Información general y cobertura" : "General information & coverage", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(url => url.searchParams.get("section") === "general");
      assert.equal(await shell!.evaluate(element => element.isConnected), true, "section navigation preserves the shell DOM");
      await page.getByLabel(es ? "Zona horaria" : "Operating timezone", { exact: true }).waitFor();
      assert.equal(await page.getByLabel(es ? "Zona horaria" : "Operating timezone", { exact: true }).isDisabled(), true, "unprepared scheduling does not block editable General fields");
      await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).fill("Saved canonical Mover");
      await page.getByRole("button", { name: es ? "Guardar perfil" : "Save profile" }).click();
      await page.getByRole("status").filter({ hasText: es ? "Perfil guardado" : "Profile saved" }).waitFor();
      assert.equal(writes, 1);
      await page.getByRole("button", { name: es ? "Guardar y confirmar perfil completo" : "Save and confirm profile complete", exact: true }).click();
      await page.getByText(es ? "La finalización del perfil está confirmada." : "Profile completion is confirmed.", { exact: false }).waitFor();
      assert.equal(profiles.a.onboardingComplete, true);
      assert.equal(partners[0].partnerStatus, "active", "profile completion does not rewrite activation");
      await page.getByRole("heading", { name: "Saved canonical Mover", exact: true }).waitFor();
      await page.reload();
      assert.equal(await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).inputValue(), "Saved canonical Mover");
      await page.getByText("owner-a@example.test", { exact: true }).waitFor();
      await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).fill("UNSAVED ROLE DRAFT");
      await page.evaluate(() => (window as any).setMoverTestScope());
      await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).waitFor();
      assert.equal(await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).inputValue(), "Saved canonical Mover");
       for (const section of ["finance", "quality", "activity", "documents", "jobs"]) {
        await page.goto(`${base}${path}/a?lang=${lang}&section=${section}`);
         if (section === "quality") {
           await page.getByRole("heading", { name: es ? "Calidad e incidentes" : "Quality & incidents", exact: true }).waitFor();
           await page.getByText("No observed service evidence; performance unknown", { exact: false }).waitFor();
           assert.equal(await page.getByRole("button", { name: es ? "Nuevo incidente" : "New incident", exact: true }).count(), 0,
             "read-only company access must not fabricate incident write authority");
         }
         if (section === "activity") {
           await page.getByRole("heading", { name: es ? "Actividad" : "Activity", exact: true }).waitFor();
           await page.getByText("Recorded review decision", { exact: true }).waitFor();
           assert.match((await page.getByRole("link", { name: es ? "Abrir registro de origen" : "Open source record" }).getAttribute("href"))!,
             /\/partners\/a\/activity\/lifecycle\/review$/);
         }
        if (section === "finance") await page.getByRole("heading", { name: es ? "Finanzas restringidas" : "Finance access restricted" }).waitFor();
        if (section === "jobs") {
          await page.getByText("synthetic-quote", { exact: true }).waitFor();
          await page.locator('a[href="/admin/dashboard/quotes/synthetic-quote"]').waitFor();
        }
        if (section === "documents") {
          await page.getByRole("link", { name: es ? "Abrir cola filtrada" : "Open scoped review queue" }).click();
          assert.equal(new URL(page.url()).searchParams.get("partner"), "a");
          await page.getByRole("heading", { name: es ? "Documentos de Movers" : "Mover documents", exact: true }).waitFor();
          await page.goBack();
          await page.getByRole("link", { name: es ? "Abrir cola filtrada" : "Open scoped review queue" }).waitFor();
        }
      }
      for (const resource of ["fleet", "personnel"]) {
        const fleet = resource === "fleet";
        const addLabel = es ? `Añadir ${fleet ? "vehículo" : "persona"}` : `Add ${fleet ? "vehicle" : "person"}`;
        await page.goto(`${base}${path}/b?lang=${lang}&section=${resource}`);
        await page.getByRole("button", { name: addLabel, exact: true }).click();
        await page.reload();
        const name = page.getByLabel(es ? "Nombre" : "Name", { exact: false }).filter({ visible: true });
        await name.fill(`Synthetic ${resource}`);
        if (fleet) {
          const typeSelector = page.getByRole("combobox");
          await typeSelector.click();
          await page.getByRole("option", { name: /sintético|Synthetic truck/ }).click();
        }
        await page.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
        await page.waitForURL(url => url.searchParams.get(fleet ? "vehicleId" : "crewId") === `${resource}-b` && !url.searchParams.has("resourceMode"));
        await page.reload();
        await page.getByText(`Synthetic ${resource}`, { exact: true }).first().waitFor();
        await page.getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).click();
        resourceSaveFails = true;
        await name.fill(`Edited ${resource}`);
        await page.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
        await page.getByText(/Concurrent resource update/).waitFor();
        assert.equal(await name.inputValue(), `Edited ${resource}`, "failed save retains draft");
        resourceSaveFails = false;
        await page.getByRole("button", { name: es ? "Guardar" : "Save", exact: true }).click();
        await page.waitForURL(url => !url.searchParams.has("resourceMode"));
        await page.getByRole("link", { name: es ? "Documentos" : "Documents", exact: true }).last().click();
        await page.getByRole("link", { name: es ? "Abrir cola filtrada" : "Open scoped review queue" }).click();
        assert.equal(new URL(page.url()).searchParams.get(fleet ? "vehicleId" : "personnel"), `${resource}-b`);
        await page.goto(`${base}${path}/b?lang=${lang}&section=${resource}&${fleet ? "vehicleId" : "crewId"}=${resource}-b`);
        await page.getByRole("button", { name: es ? "Editar" : "Edit", exact: true }).click();
        await name.fill("RETIRED RESOURCE DRAFT");
        resourceDenied = true;
        await page.evaluate(() => (window as any).setMoverTestScope());
        await page.getByRole("button", { name: addLabel, exact: true }).waitFor();
        assert.equal(await page.getByRole("button", { name: addLabel, exact: true }).isDisabled(), true);
        assert.equal(await name.count(), 0);
        resourceDenied = false;
        resourceUnavailable = true;
        await page.reload();
        await page.getByText(es ? "No se pudo cargar esta información" : "This information could not be loaded", { exact: true }).first().waitFor();
        assert.equal(await page.getByRole("button", { name: addLabel, exact: true }).isDisabled(), true);
        resourceUnavailable = false;
        await page.getByRole("button", { name: es ? "Reintentar" : "Retry", exact: true }).first().click();
        await page.getByText(`Edited ${resource}`, { exact: true }).first().waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "mobile workspace fits viewport");
      }
      await page.goto(`${base}${path}/b?lang=${lang}&resource=calendar`);
      await page.getByText("Scoped calendar: Synthetic Mover B", { exact: true }).waitFor();
      optionalUnavailable = true;
      await page.goto(`${base}${path}/a?lang=${lang}`);
      await page.getByRole("heading", { name: "Saved canonical Mover", exact: true }).waitFor();
      await page.getByText(es ? /Preparación no disponible/ : /Readiness unavailable/).first().waitFor();
      await page.getByRole("link", { name: es ? "Información general y cobertura" : "General information & coverage", exact: true }).click();
      await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).waitFor();
      profileDenied = true;
      await page.reload();
      await page.getByRole("alert").filter({ hasText: es ? "Acceso denegado" : "access was denied" }).waitFor();
      await page.getByRole("heading", { name: "Saved canonical Mover", exact: true }).waitFor();
      profileDenied = false;
      holdNext = true;
      const started = new Promise<void>(resolve => { readStarted = resolve; });
      await page.goto(`${base}${path}/a?lang=${lang}&section=general`);
      await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error("Held profile read did not start")), 15000))]);
      await page.goto(`${base}${path}/b?lang=${lang}&section=general`);
      await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).waitFor();
      pendingRead?.();
      assert.equal(await page.getByLabel(es ? "Nombre legal" : "Company name", { exact: true }).inputValue(), "Synthetic Mover B");
      await page.goto(`${base}/admin/dashboard/movers/old-user?lang=${lang}&section=documents#documents`);
      await page.waitForURL(url => url.pathname === `${path}/a`);
      await page.getByRole("link", { name: es ? "Abrir cola filtrada" : "Open scoped review queue" }).waitFor();
      assert.equal(await shell!.evaluate(element => element.isConnected).catch(() => false), false, "reload deliberately replaces fixture shell");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    releaseHeldRead?.();
    await browser.close(); await vite.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
});
