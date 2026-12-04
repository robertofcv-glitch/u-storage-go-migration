import test, { mock } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { clerkClient } from "@clerk/express";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "./db";
import { registerRoutes } from "./routes";
import { INITIAL_ADMIN_EMAIL } from "./clerkIdentity";
import { freshLaunchState, users, userRoles, platformRoles, platformRoleModules, quotes, operationalServices,
  quoteDocuments, quoteIntakeAttachments, dossierEntries, serviceEvidenceFiles, quoteActivityLog, quoteOfferRevisions, quoteFinalOfferStates } from "@shared/schema";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import { validateDossierFile } from "./services/dossierFiles";
import { readFile } from "node:fs/promises";
import { storage } from "./storage";
import sharp from "sharp";
import PDFDocument from "pdfkit";
import JSZip from "jszip";
import { recordDossierEntry } from "./services/dossier";
import { configureApprovedDossierStore, pauseDossierObjectWrites } from "./services/dossierBinaryPersistence";
import { binaryHash, type PrivateBinaryStore } from "./services/dossierBinaryStore";
import { recoverDossierOrphan } from "./services/dossierOrphanRecovery";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("shared dossier retains server provenance, cross-source security, originals, retries and missing-schema reads", { timeout: 120000 }, async t => {
  process.env.FRESH_LAUNCH_MODE = "true";
  process.env.CLERK_SECRET_KEY = "sk_test_synthetic_not_a_provider_credential";
  process.env.SESSION_SECRET = "synthetic_dossier_test_secret";
  await db.insert(freshLaunchState).values({ key: "setup-imported", manifestDigest: "synthetic" }).onConflictDoNothing();
  mock.method(clerkClient.sessions, "getSession", async (subject: string) => ({ status: "active", userId: subject }));
  mock.method(clerkClient.users, "getUser", async (subject: string) => ({
    id: subject, primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: subject === "root" ? INITIAL_ADMIN_EMAIL : `dossier-${subject}@u-storagelogistics.com`, verification: { status: "verified" } }],
  }));
  const app = express(); app.use(express.json({ limit: "15mb" }));
  app.use((req, _res, next) => {
    const subject = /fixture_provider=(\w+)/.exec(req.headers.cookie || "")?.[1];
    (req as any).auth = Object.assign(() => ({ tokenType: "session_token", userId: subject || null, sessionId: subject || null }),
      { [Symbol.for("@clerk/express.auth")]: true }); next();
  });
  const server = createServer(app);
  await registerRoutes(server, app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const cookies: Record<string, string> = {};
  const request = async (actor: string, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api${path}`, {
      method, headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${address.port}`,
        Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("launch.preferences="));
    if (cookie) cookies[actor] = cookie.split(";")[0];
    return response;
  };
  const json = async (actor: string, path: string) => {
    const response = await request(actor, path); assert.equal(response.status, 200, await response.clone().text()); return response.json();
  };
  try {
    const policies: Record<string, string[]> = {
      reader: ["module:quotes"], ops: [C.SERVICE_READ, C.SERVICE_OPERATIONS_EXECUTE],
      both: ["module:quotes", C.SERVICE_READ], denied: [],
      serviceoverview: ["module:quotes", SALES_SECTIONS.overview, "action:quotes:manage", C.SERVICE_READ],
    };
    for (const actor of ["root", ...Object.keys(policies)]) {
      const response = await request(actor, "/impersonate/current");
      assert.equal(response.status, 200, await response.clone().text());
      if (actor === "root") continue;
      const user = (await response.json()).user;
      const [role] = await db.insert(platformRoles).values({ slug: `dossier_${actor}`, name: actor }).returning();
      await db.insert(userRoles).values([{ userId: user.id, role: "admin" }, { userId: user.id, role: role.slug }]);
      if (policies[actor].length) await db.insert(platformRoleModules).values(policies[actor].map(moduleKey => ({ roleId: role.id, moduleKey })));
    }
    const [q] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "studio", serviceMode: "general_point_to_point",
      commercialStage: "under_review", workflowMode: "dispatch", workflowStatus: "under_review",
      finalReview: { preparationDraft: { serviceTimezone: "America/Mexico_City" } } }).returning();
    const base = `/admin/quotes/${q.id}/dossier`;
    const file = { fileName: "../notes.txt", mimeType: "text/plain", fileSize: 5,
      dataBase64: Buffer.from("hello").toString("base64"), key: "dossier-review-key", expectedReviewVersion: 0,
      materialOrigin: "Recibido por teléfono" };
    let uploadedId: string;
    await t.test("strict provenance and type validation, no unauthorized uploads", async () => {
      assert.equal((await request("root", base + "/review", "POST", { ...file, commercialStage: "confirmed" })).status, 400);
      assert.equal((await request("reader", base, "POST", file)).status, 403);
      assert.equal((await request("root", base, "POST", { ...file, mimeType: "image/jpeg" })).status, 415);
      assert.equal((await request("root", base, "POST", { ...file, fileSize: 7 })).status, 400);
      assert.equal((await request("root", base, "POST", { ...file, expectedReviewVersion: 5 })).status, 409);
      const response = await request("root", base + "/review", "POST", file);
      assert.equal(response.status, 201, await response.clone().text()); uploadedId = (await response.json()).id;
      const page = await json("root", base);
      assert.equal(page.items.length, 1);
      const p = page.items[0].provenance;
      assert.equal(p.commercialStage, "under_review"); assert.equal(p.section, "inventory");
      assert.equal(p.module, "quote"); assert.ok(p.actorId); assert.equal(p.system, false);
      assert.equal(p.timezone, "America/Mexico_City"); assert.equal(p.materialOrigin, null);
      assert.equal(p.verifiedMime, "text/plain"); assert.equal(p.byteSize, 5);
      assert.equal(p.sha256, binaryHash(Buffer.from("hello")));
      assert.equal(page.items[0].fileName, ".._notes.txt");
      assert.equal(JSON.stringify(page).includes("aGVsbG8="), false);
      assert.equal((await request("root", page.items[0].contentUrl.replace(/^\/api/, ""))).status, 200);
    });
    await t.test("retries and concurrent writes produce one file and one activity", async () => {
      const retry = await request("root", base + "/review", "POST", file);
      assert.equal(retry.status, 201); assert.equal((await retry.json()).duplicate, true);
      assert.equal((await request("root", base + "/review", "POST", { ...file, dataBase64: Buffer.from("other").toString("base64") })).status, 409);
      const concurrent = await Promise.all(["parallel-a", "parallel-b"].map(key =>
        request("root", base, "POST", { ...file, key, expectedReviewVersion: 1 })));
      assert.deepEqual(concurrent.map(r => r.status).sort(), [201, 409]);
      const activity = await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id));
      assert.equal(activity.filter(a => a.actionType === "dossier.uploaded").length, 2);
    });
    await t.test("a stage change committed ahead of a queued upload cannot acquire stale provenance", async () => {
      const [queuedQuote] = await db.insert(quotes).values({ fromAddress: "Synthetic origin", toAddress: "Synthetic destination",
        homeSize: "studio", serviceMode: "general_point_to_point", commercialStage: "under_review" }).returning();
      const locker = await pool.connect();
      try {
        await locker.query("BEGIN");
        await locker.query("select pg_advisory_xact_lock(hashtextextended($1,0))", ["quote:" + queuedQuote.id]);
        const arrived = new Promise<void>(resolve => server.once("request", () => resolve()));
        const pending = request("root", `/admin/quotes/${queuedQuote.id}/dossier`, "POST", { ...file, key: "queued-stage-upload" });
        await arrived;
        await locker.query("update quotes set commercial_stage='confirmed' where id=$1", [queuedQuote.id]);
        await locker.query("COMMIT");
        assert.equal((await pending).status, 409);
        assert.equal((await db.select().from(dossierEntries).where(eq(dossierEntries.quoteId, queuedQuote.id))).length, 0);
      } finally { await locker.query("ROLLBACK"); locker.release(); }
    });
    const [service] = await db.insert(operationalServices).values({ quoteId: q.id, stage: "in_progress", snapshot: { timezone: "America/Mexico_City" } }).returning();
    const serviceBase = `/admin/services/${service.id}/dossier`;
    await t.test("continuity has no byte copies and service evidence cannot alter frozen inputs", async () => {
      await db.update(quotes).set({ commercialStage: "confirmed", workflowStatus: "confirmed" }).where(eq(quotes.id, q.id));
      assert.equal((await request("root", base, "POST", { ...file, key: "after-service" })).status, 409);
      const before = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
      const response = await request("root", serviceBase, "POST", { ...file, key: "service-file-key" });
      assert.equal(response.status, 201, await response.clone().text());
      const id = (await response.json()).id;
      assert.equal((await db.select().from(quoteIntakeAttachments).where(eq(quoteIntakeAttachments.quoteId, q.id))).length, 2);
      const fromQuote = await json("root", base), fromService = await json("root", serviceBase);
      assert.deepEqual(fromQuote.items, fromService.items.map((item: any) => ({
        ...item, contentUrl: item.contentUrl.replace(`/services/${service.id}`, `/quotes/${q.id}`),
        thumbnailUrl: item.thumbnailUrl?.replace(`/services/${service.id}`, `/quotes/${q.id}`) || null,
      })));
      const added = fromQuote.items.find((i: any) => i.sourceId === id);
      assert.equal(added.provenance.section, "history"); assert.equal(added.provenance.serviceStage, "in_progress");
      assert.equal(added.provenance.module, "service");
      assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), before);
      await db.update(operationalServices).set({ stage: "service_performed" }).where(eq(operationalServices.id, service.id));
      const after = await json("root", base);
      assert.equal(after.items.find((i: any) => i.sourceId === id).provenance.serviceStage, "in_progress");
      assert.equal(after.items.find((i: any) => i.sourceId === uploadedId).provenance.commercialStage, "under_review");
      assert.equal((await json("root", base + "?module=service&section=history")).items.length, 1);
      assert.equal((await json("root", base + "?stage=in_progress")).items.length, 1);
    });
    await t.test("each content path enforces both context and original source access", async () => {
      const page = await json("root", base), operational = page.items.find((i: any) => i.source === "service_file");
      // Existing policy deliberately gives quote-module readers service reads,
      // not service writes. The dossier must preserve that policy.
      assert.equal((await request("reader", serviceBase)).status, 200);
      const servicePage = await json("ops", serviceBase);
      assert.equal(servicePage.items.some((i: any) => i.source === "service_file"), true);
      assert.equal(servicePage.items.some((i: any) => i.source === "intake"), true);
      assert.ok(servicePage.denied.includes("legacy_pdf"));
      assert.ok(servicePage.denied.includes("final_offer"));
      const scopedFile = servicePage.items.find((i: any) => i.source === "service_file");
      assert.equal((await request("ops", scopedFile.contentUrl.replace("/api", ""))).status, 200);
      assert.equal((await request("denied", base)).status, 403);
      assert.equal((await request("ops", operational.contentUrl.replace("/api", ""))).status, 403);
      assert.equal((await request("ops", operational.contentUrl.replace("/api", "") + "?thumbnail=1")).status, 403);
      assert.equal((await json("reader", base)).items.some((i: any) => i.source === "service_file"), true);
      assert.equal((await request("both", serviceBase, "POST", { ...file, key: "reader-service-upload" })).status, 403);
      const [other] = await db.insert(quotes).values({ fromAddress: "Other", toAddress: "Other", homeSize: "studio", serviceMode: "general_point_to_point" }).returning();
      assert.equal((await request("root", `/admin/quotes/${other.id}/dossier/intake/${uploadedId}/content`)).status, 404);
      const timeline = await json("root", `/admin/quotes/${q.id}/timeline`);
      assert.equal(timeline.events.filter((e: any) => e.dossierItem).length, 3);
      const restrictedTimeline = await json("reader", `/admin/quotes/${q.id}/timeline`);
      assert.equal(restrictedTimeline.events.some((e: any) => e.dossierItem?.source === "service_file"), true);
    });
    await t.test("historical and prepared/sent PDFs remain original, unknown provenance is explicit", async () => {
      const pdf = Buffer.from("%PDF-1.4\noriginal\n%%EOF");
      const [old] = await db.insert(quoteDocuments).values({ quoteId: q.id, fileName: "old.pdf", pdfData: pdf.toString("base64"), version: 1 }).returning();
      const [offer] = await db.insert(quoteOfferRevisions).values({ quoteId: q.id, version: 1, amount: "100", snapshot: {}, preparedAt: new Date() }).returning();
      await db.insert(quoteFinalOfferStates).values({ quoteId: q.id, offerRevisionId: offer.id, sendKey: "test-offer-dossier",
        pdfEs: pdf.toString("base64"), pdfEn: pdf.toString("base64") });
      const beforeCount = (await db.select().from(dossierEntries)).length;
      let page = await json("root", base + "?kind=documents");
      assert.equal(page.items.length, 2); assert.ok(page.items.every((i: any) => i.provenance === null));
      for (const item of page.items) {
        const response = await request("root", item.contentUrl.replace("/api", ""));
        assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
      }
      assert.equal((await db.select().from(dossierEntries)).length, beforeCount, "reading is not generation");
      await db.update(quoteFinalOfferStates).set({ acceptedAt: new Date(), deliveryState: "sent" }).where(eq(quoteFinalOfferStates.offerRevisionId, offer.id));
      page = await json("root", base + "?kind=documents");
      assert.equal(page.items.find((i: any) => i.source === "final_offer").documentState, "sent");
      assert.equal((await json("reader", base + "?kind=documents")).items.length, 1);
      assert.ok((await json("reader", base + "?kind=documents")).denied.includes("final_offer"));
      assert.equal((await request("reader", base + `/final_offer/${offer.id}/content`)).status, 403);
      const opsPage = await json("ops", serviceBase + "?kind=documents");
      assert.equal(opsPage.items.length, 0, "restricted filenames are not projected through service authority");
      assert.equal((await request("ops", serviceBase + `/legacy_pdf/${old.id}/content`)).status, 403);
      assert.equal((await request("ops", serviceBase + `/final_offer/${offer.id}/content`, "GET", undefined, { Range: "bytes=0-10" })).status, 403);
      const scopedOverview = await json("serviceoverview", serviceBase + "?kind=documents");
      assert.equal(scopedOverview.items.length, 0, "other Sales sections do not grant original quote-document access");
      assert.equal((await request("serviceoverview", serviceBase + `/final_offer/${offer.id}/content`)).status, 403);
      await storage.createQuoteDocument({ quoteId: q.id, fileName: "new.pdf", pdfData: pdf.toString("base64") });
      assert.equal((await db.select().from(dossierEntries)).length, beforeCount + 1);
      assert.ok((await json("root", base + "?kind=documents")).items.find((i: any) => i.sourceId !== old.id && i.source === "legacy_pdf").provenance.system);
      assert.equal((await json("root", base + "?limit=1")).nextOffset, 1);
    });
    await t.test("optional schema absence does not hide old sources or open-record reads", async () => {
      await pool.query("ALTER TABLE quote_intake_attachments RENAME COLUMN uploaded_by TO uploaded_by_unavailable");
      try {
        const partial = await json("ops", serviceBase);
        assert.ok(partial.failed.includes("intake"));
        assert.ok(partial.items.some((i: any) => i.source === "service_file"));
        assert.equal(partial.unavailable.includes("intake"), false, "failed queries are not missing storage or empty sources");
      } finally { await pool.query("ALTER TABLE quote_intake_attachments RENAME COLUMN uploaded_by_unavailable TO uploaded_by"); }
      await pool.query("ALTER TABLE dossier_entries RENAME TO dossier_entries_unavailable");
      try {
        const page = await json("root", base);
        assert.ok(page.unavailable.includes("dossier_storage")); assert.equal(page.canUpload, false);
        assert.ok(page.items.some((i: any) => i.source === "intake"));
        assert.ok(page.items.some((i: any) => i.source === "service_file"), "missing provenance storage must not hide existing service binaries");
        const servicePage = await json("root", serviceBase);
        assert.deepEqual(servicePage.items.map((i: any) => i.id), page.items.map((i: any) => i.id));
        assert.equal((await request("root", serviceBase, "POST", { ...file, key: "missing-schema" })).status, 503);
        assert.equal((await request("root", `/admin/quotes/${q.id}`)).status, 200);
      } finally { await pool.query("ALTER TABLE dossier_entries_unavailable RENAME TO dossier_entries"); }
      const migration = await readFile("migrations/0093_shared_dossier.sql", "utf8");
      await pool.query(migration); await pool.query(migration);
      const binaryMigration = await readFile("migrations/0094_dossier_binary_storage.sql", "utf8");
      await pool.query(binaryMigration); await pool.query(binaryMigration);
      assert.equal((await db.select().from(serviceEvidenceFiles).where(eq(serviceEvidenceFiles.quoteId, q.id))).length, 1);
    });
    await t.test("validated video reuses one source, provenance and event with authenticated ranges and historical fallback", async () => {
      const directory = await mkdtemp(join(tmpdir(), "dossier-api-video-"));
      try {
        const beforeQuote = await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) });
        const beforeService = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) });
        const countEvents = async () => (await db.select().from(quoteActivityLog).where(eq(quoteActivityLog.quoteId, q.id))).length;
        let events = await countEvents();
        for (const [extension, encoder] of [["mp4", "libx264"], ["webm", "libvpx-vp9"]]) {
          const output = join(directory, `sample.${extension}`);
          execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=purple:s=64x64:r=10:d=1",
            "-an", "-c:v", encoder, "-pix_fmt", "yuv420p", "-threads", "1", output]);
          const bytes = await readFile(output);
          const payload = { ...file, key: `video-${extension}-stable-key`, fileName: `sample.${extension}`,
            mimeType: `video/${extension}`, fileSize: bytes.length, dataBase64: bytes.toString("base64") };
          const { dataBase64: _encoded, ...metadata } = payload;
          const response = await fetch(`http://127.0.0.1:${address.port}/api${serviceBase}`, {
            method: "POST", headers: { "Content-Type": "application/octet-stream", Origin: `http://127.0.0.1:${address.port}`,
              Cookie: `fixture_provider=ops; ${cookies.ops || ""}`, "X-Dossier-Metadata": encodeURIComponent(JSON.stringify(metadata)) },
            body: bytes,
          });
          assert.equal(response.status, 201, await response.clone().text());
          const id = (await response.json()).id;
          const retry = await request("ops", serviceBase, "POST", payload);
          assert.equal(retry.status, 201); assert.equal((await retry.json()).duplicate, true);
          assert.equal(await countEvents(), ++events, "one upload event, not one per view/retry");
          const scoped = (await json("ops", serviceBase + "?type=video")).items.find((i: any) => i.sourceId === id);
          const quoteItem = (await json("root", base + "?type=video")).items.find((i: any) => i.sourceId === id);
          assert.equal(scoped.id, quoteItem.id); assert.deepEqual(scoped.provenance, quoteItem.provenance);
          assert.equal(scoped.playbackSupported, true);
          assert.equal(scoped.provenance.serviceStage, beforeService?.stage);
          assert.equal(scoped.provenance.section, "history");
          assert.equal(scoped.provenance.originRecordId, service.id);
          assert.equal((await db.select().from(serviceEvidenceFiles).where(eq(serviceEvidenceFiles.id, id))).length, 1);
          const url = scoped.contentUrl.replace(/^\/api/, "");
          const full = await request("ops", url);
          assert.equal(full.status, 200); assert.match(full.headers.get("content-disposition")!, /^inline/);
          assert.equal(full.headers.get("x-content-type-options"), "nosniff");
          assert.match(full.headers.get("cache-control")!, /no-store/);
          assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
          for (const [range, start, end] of [["bytes=0-15", 0, 15], ["bytes=16-", 16, bytes.length - 1],
            ["bytes=-8", bytes.length - 8, bytes.length - 1]] as const) {
            const partial = await request("ops", url, "GET", undefined, { Range: range });
            assert.equal(partial.status, 206); assert.equal(partial.headers.get("content-range"), `bytes ${start}-${end}/${bytes.length}`);
            assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(start, end + 1));
          }
          for (const range of ["bytes=99999999-", "bytes=0-3,8-10", "bytes=-0", "bytes=8-2", "garbage"]) {
            const invalid = await request("ops", url, "GET", undefined, { Range: range });
            assert.equal(invalid.status, 416); assert.equal(invalid.headers.get("content-range"), `bytes */${bytes.length}`);
          }
          assert.equal((await request("denied", url, "GET", undefined, { Range: "bytes=0-15" })).status, 403);
          const [unrelated] = await db.insert(quotes).values({ fromAddress: "Other", toAddress: "Other", homeSize: "studio", serviceMode: "general_point_to_point" }).returning();
          assert.equal((await request("root", `/admin/quotes/${unrelated.id}/dossier/service_file/${id}/content`, "GET", undefined, { Range: "bytes=0-15" })).status, 404);
          const download = await request("ops", url + "?download=1", "GET", undefined, { Range: "bytes=0-15" });
          assert.equal(download.status, 200); assert.match(download.headers.get("content-disposition")!, /^attachment/);
          assert.equal(await countEvents(), events, "viewing/downloading cannot record review, PDF generation or messaging");
          await assert.rejects(validateDossierFile({ ...payload, mimeType: extension === "mp4" ? "video/webm" : "video/mp4" }));
          const corrupt = bytes.subarray(0, Math.floor(bytes.length / 2));
          await assert.rejects(validateDossierFile({ ...payload, fileSize: corrupt.length, dataBase64: corrupt.toString("base64") }));
          const rejected = await request("ops", serviceBase, "POST", { ...payload, key: `spoofed-${extension}-key`,
            fileSize: 13, dataBase64: Buffer.from("not real data").toString("base64") });
          assert.equal(rejected.status, 415);
          assert.equal(await countEvents(), events, "rejected bytes cannot create a record or timeline event");
        }
        const [historic] = await db.insert(serviceEvidenceFiles).values({ quoteId: q.id, fileName: "legacy.mov",
          mimeType: "video/mp4", fileSize: 5, fileData: Buffer.from("older").toString("base64") }).returning();
        const item = (await json("ops", serviceBase + "?type=video")).items.find((i: any) => i.sourceId === historic.id);
        assert.equal(item.playbackSupported, false); assert.equal(item.provenance, null);
        const fallback = await request("ops", item.contentUrl.replace(/^\/api/, ""), "GET", undefined, { Range: "bytes=0-2" });
        assert.equal(fallback.status, 200); assert.match(fallback.headers.get("content-disposition")!, /^attachment/);
        assert.match(fallback.headers.get("content-type")!, /application\/octet-stream/);
        assert.deepEqual(await db.query.quotes.findFirst({ where: eq(quotes.id, q.id) }), beforeQuote);
        assert.deepEqual(await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) }), beforeService);
      } finally { await rm(directory, { recursive: true, force: true }); }
    });
    await t.test("invalid bytes, active payloads and bogus encodings are rejected", async () => {
      await assert.rejects(validateDossierFile({ ...file, dataBase64: "!!!!" }));
      await assert.rejects(validateDossierFile({ ...file, mimeType: "image/svg+xml" }));
      await assert.rejects(validateDossierFile({ ...file, mimeType: "application/pdf" }));
      await assert.rejects(validateDossierFile({ ...file, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
      await assert.rejects(validateDossierFile({ ...file, dataBase64: Buffer.from([0, 1, 2, 3, 4]).toString("base64") }));
      const fakePdf = Buffer.from("%PDF-1.7\nnot an actual PDF\n%%EOF");
      await assert.rejects(validateDossierFile({ ...file, mimeType: "application/pdf", fileSize: fakePdf.length, dataBase64: fakePdf.toString("base64") }));
      const zip = new JSZip();
      zip.file("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
      zip.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>');
      const office = await zip.generateAsync({ type: "nodebuffer" });
      const officeFile = { ...file, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileSize: office.length, dataBase64: office.toString("base64") };
      await validateDossierFile(officeFile);
      zip.file("word/document.xml", "<invalid>");
      const corruptOffice = await zip.generateAsync({ type: "nodebuffer" });
      await assert.rejects(validateDossierFile({ ...officeFile, fileSize: corruptOffice.length, dataBase64: corruptOffice.toString("base64") }));
    });
    await t.test("safe image thumbnails, genuine PDFs, generation variants and audit rollback", async () => {
      const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#abcdef" } }).jpeg().toBuffer();
      const response = await request("root", serviceBase, "POST", { ...file, key: "safe-image-key", fileName: "photo.jpg",
        mimeType: "image/jpeg", fileSize: image.length, dataBase64: image.toString("base64") });
      assert.equal(response.status, 201, await response.clone().text());
      const imageId = (await response.json()).id;
      const page = await json("root", base + "?type=image&module=service");
      assert.equal(page.items.length, 1); assert.equal(page.items[0].sourceId, imageId);
      const thumbnail = await request("root", page.items[0].thumbnailUrl.replace("/api", ""));
      assert.equal(thumbnail.status, 200); assert.equal(thumbnail.headers.get("content-type"), "image/jpeg");
      assert.equal((await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata()).format, "jpeg");
      const pdf = await new Promise<Buffer>(resolve => {
        const doc = new PDFDocument(); const chunks: Buffer[] = [];
        doc.on("data", chunk => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.text("Synthetic document"); doc.end();
      });
      assert.equal((await validateDossierFile({ ...file, mimeType: "application/pdf", fileSize: pdf.length, dataBase64: pdf.toString("base64") })).bytes.length, pdf.length);
      const offer = (await db.select().from(quoteOfferRevisions).where(eq(quoteOfferRevisions.quoteId, q.id)))[0];
      await db.update(quoteFinalOfferStates).set({ paymentBinding: { pdfEs: pdf.toString("base64"), pdfEn: pdf.toString("base64") } })
        .where(eq(quoteFinalOfferStates.offerRevisionId, offer.id));
      await db.transaction(tx => recordDossierEntry(tx, { quote: q, source: "final_offer_bound", sourceId: offer.id,
        actorId: null, section: "preview", operation: "generation", system: true }));
      const docs = await json("root", base + "?kind=documents");
      const bound = docs.items.find((i: any) => i.source === "final_offer_bound");
      assert.ok(bound); assert.equal(bound.provenance.system, true);
      assert.equal(docs.items.find((i: any) => i.source === "final_offer").documentState, "prepared_original");
      const originalBytes = await request("root", bound.contentUrl.replace("/api", ""));
      assert.deepEqual(Buffer.from(await originalBytes.arrayBuffer()), pdf);
      const entriesBefore = (await db.select().from(dossierEntries)).length;
      const filesBefore = (await db.select().from(serviceEvidenceFiles)).length;
      await pool.query(`CREATE FUNCTION dossier_fixture_reject_activity() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.action_type='dossier.uploaded' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER dossier_fixture_reject BEFORE INSERT ON quote_activity_log FOR EACH ROW EXECUTE FUNCTION dossier_fixture_reject_activity()`);
      try {
        assert.equal((await request("root", serviceBase, "POST", { ...file, key: "rollback-file-key" })).status, 503);
        assert.equal((await db.select().from(dossierEntries)).length, entriesBefore);
        assert.equal((await db.select().from(serviceEvidenceFiles)).length, filesBefore);
      } finally { await pool.query("DROP TRIGGER dossier_fixture_reject ON quote_activity_log; DROP FUNCTION dossier_fixture_reject_activity()"); }
    });
    await t.test("bounded binary transport preserves authorization and private persistence recovers uncertain writes", async () => {
      const objects = new Map<string, Buffer>(); let failWrite = true; let writes = 0;
      const fixtureStore: PrivateBinaryStore = { target: "isolated-fixture",
        async read(key) { return objects.get(key) || null; },
        async putIfAbsent(key, bytes) {
          const previous = objects.get(key);
          if (previous && !previous.equals(bytes)) throw new Error("Identity conflict");
          if (!previous) { objects.set(key, Buffer.from(bytes)); writes++; }
          if (failWrite) { failWrite = false; throw new Error("Ambiguous write"); }
        },
        async deleteVerified(key: string, sha256: string) {
          const bytes = objects.get(key);
          if (bytes && binaryHash(bytes) !== sha256) throw new Error("Integrity mismatch");
          objects.delete(key);
        } };
      configureApprovedDossierStore(fixtureStore, { target: "isolated-fixture", approved: true });
      const send = async (actor: string, key: string, bytes = Buffer.from("binary fixture")) => fetch(`http://127.0.0.1:${address.port}/api${serviceBase}`, {
        method: "POST", headers: { "Content-Type": "application/octet-stream", Origin: `http://127.0.0.1:${address.port}`,
          Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}`,
          "X-Dossier-Metadata": encodeURIComponent(JSON.stringify({ fileName: "binary.txt", mimeType: "text/plain",
            fileSize: bytes.length, key })) }, body: bytes });
      assert.equal((await send("reader", "binary-denied")).status, 403);
      assert.equal((await send("root", "binary-recovery")).status, 503);
      let intent = (await pool.query("select * from dossier_binary_objects")).rows[0];
      assert.equal(intent.state, "pending");
      assert.equal((await recoverDossierOrphan({ quoteId: q.id, source: "service_file", sourceId: intent.source_id, mode: "inspect" })).eligible, false,
        "a recent or in-flight intent cannot be removed");
      pauseDossierObjectWrites();
      assert.equal((await send("root", "binary-recovery")).status, 503, "rollback cannot fall back after an uncertain private write");
      configureApprovedDossierStore(fixtureStore, { target: "isolated-fixture", approved: true });
      const response = await send("root", "binary-recovery");
      assert.equal(response.status, 201, await response.clone().text());
      const uploaded = await response.json(); assert.equal(writes, 1);
      intent = (await pool.query("select * from dossier_binary_objects")).rows[0];
      assert.equal(intent.state, "committed");
      assert.equal((await send("root", "binary-recovery")).status, 201);
      const original = await request("root", `${serviceBase}/service_file/${uploaded.id}/content`);
      assert.equal(original.status, 200); assert.equal(await original.text(), "binary fixture");
      const row = await db.query.serviceEvidenceFiles.findFirst({ where: eq(serviceEvidenceFiles.id, uploaded.id) });
      assert.equal(row?.fileData, "", "object-backed originals are not duplicated as database base64");
      await pool.query("update dossier_binary_objects set created_at=now()-interval '8 days'");
      assert.equal((await recoverDossierOrphan({ quoteId: q.id, source: "service_file", sourceId: uploaded.id, mode: "remove", approvedTarget: "isolated-fixture" })).eligible, false);
      pauseDossierObjectWrites();
      assert.equal((await request("root", `${serviceBase}/service_file/${uploaded.id}/content`)).status, 200,
        "pausing new object writes preserves committed object reads");
      configureApprovedDossierStore(fixtureStore, { target: "isolated-fixture", approved: true });
      failWrite = true;
      assert.equal((await send("root", "abandoned-intent")).status, 503);
      const abandoned = (await pool.query("select * from dossier_binary_objects where state='pending'")).rows[0];
      await pool.query("update dossier_binary_objects set created_at=now()-interval '8 days' where state='pending'");
      assert.equal((await recoverDossierOrphan({ quoteId: q.id, source: "service_file", sourceId: abandoned.source_id, mode: "inspect" })).eligible, true);
      assert.equal((await recoverDossierOrphan({ quoteId: q.id, source: "service_file", sourceId: abandoned.source_id, mode: "remove", approvedTarget: "isolated-fixture" })).removed, true);
      assert.equal(objects.has(abandoned.object_key), false);
      objects.set(intent.object_key, Buffer.from("corruption"));
      assert.equal((await request("root", `${serviceBase}/service_file/${uploaded.id}/content`)).status, 503,
        "a corrupt mapped object never falls back to another store");
      assert.equal((await send("root", "oversize-key", Buffer.alloc(10 * 1024 * 1024 + 1, 65))).status, 413);
    });
    await t.test("heavy video is gated, consented, reauthorized and committed once with shared private seeking", async () => {
      const directory = await mkdtemp(join(tmpdir(), "heavy-dossier-api-"));
      const objects = new Map<string, Buffer>();
      let failWrite = false, writes = 0;
      let onPut: (() => Promise<void>) | undefined;
      const store: PrivateBinaryStore = { target: "isolated-fixture",
        async read(key) { return objects.get(key) || null; },
        async putIfAbsent(key, bytes) {
          const old = objects.get(key);
          if (old && !old.equals(bytes)) throw new Error("Identity conflict");
          if (!old) { objects.set(key, Buffer.from(bytes)); writes++; }
          if (onPut) await onPut();
          if (failWrite) { failWrite = false; throw new Error("Lost provider response"); }
        } };
      const moviePath = join(directory, "original.mp4");
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=128x72:r=30:d=1",
        "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-c:a", "aac", "-threads", "1", moviePath]);
      const free = Buffer.alloc(11 * 1024 * 1024); free.writeUInt32BE(free.length); free.write("free", 4);
      const bytes = Buffer.concat([await readFile(moviePath), free]);
      const metadata = { fileName: "original.mp4", mimeType: "video/mp4", fileSize: bytes.length,
        key: "9b9edaa2-2f42-4eb3-bab8-7a8226223557", consent: true };
      const videoBase = serviceBase + "/video";
      const receive = (path: string, actor = "root") => fetch(`http://127.0.0.1:${address.port}/api${path}`, {
        method: "PUT", headers: { "Content-Type": "application/octet-stream", "X-Dossier-Metadata": "video",
          Origin: `http://127.0.0.1:${address.port}`, Cookie: `fixture_provider=${actor}; ${cookies[actor] || ""}` }, body: bytes });
      const ready = async (path: string, actor = "root") => {
        for (let attempt = 0; attempt < 200; attempt++) {
          const job = await json(actor, path);
          if (job.state === "ready") return job;
          if (["failed", "cancelled"].includes(job.state)) assert.fail(job.message);
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.fail("Video processing did not finish within fixture budget");
      };
      try {
        pauseDossierObjectWrites();
        const capability = await json("root", serviceBase);
        assert.equal(capability.videoUpload.enabled, false);
        assert.match(capability.videoUpload.reason, /not configured/);
        assert.equal((await request("root", videoBase, "POST", metadata)).status, 503);
        configureApprovedDossierStore(store, { target: "isolated-fixture", approved: true });
        const migration = await readFile("migrations/0100_dossier_video_size.sql", "utf8");
        await pool.query(migration); await pool.query(migration);
        assert.equal((await json("root", serviceBase)).videoUpload.enabled, true);
        assert.equal((await request("reader", videoBase, "POST", metadata)).status, 403);
        assert.equal((await request("root", videoBase, "POST", { ...metadata, consent: false })).status, 400);
        assert.equal((await request("root", videoBase, "POST", { ...metadata, fileSize: 250 * 1024 * 1024 + 1 })).status, 400);
        const eventsBefore = (await db.select().from(quoteActivityLog)).length;
        const create = await request("root", videoBase, "POST", metadata);
        assert.equal(create.status, 201, await create.clone().text());
        const job = await create.json(), path = `${videoBase}/${job.jobId}`;
        assert.equal((await (await request("root", videoBase, "POST", metadata)).json()).jobId, job.jobId);
        assert.equal((await request("ops", path)).status, 404, "job is private to uploading actor");
        assert.equal((await receive(path)).status, 202);
        await ready(path);
        assert.equal((await db.select().from(quoteActivityLog)).length, eventsBefore, "processing creates no evidence or activity");
        const otherBase = `/admin/quotes/${q.id}/dossier/video/${job.jobId}`;
        assert.equal((await request("root", otherBase)).status, 404, "same quote in a different source context cannot adopt job");
        pauseDossierObjectWrites();
        assert.equal((await request("root", path + "/commit", "POST", {})).status, 503);
        configureApprovedDossierStore(store, { target: "isolated-fixture", approved: true });
        failWrite = true;
        assert.equal((await request("root", path + "/commit", "POST", {})).status, 503);
        const pending = (await pool.query("select * from dossier_binary_objects where state='pending'")).rows.find(r => r.byte_size === job.resultBytes) ||
          (await pool.query("select * from dossier_binary_objects where state='pending'")).rows[0];
        assert.ok(pending.upload_lease_until);
        await pool.query("update dossier_binary_objects set created_at=now()-interval '8 days' where source_id=$1", [pending.source_id]);
        assert.equal((await recoverDossierOrphan({ quoteId: q.id, source: "service_file", sourceId: pending.source_id, mode: "inspect" })).eligible, false);
        const commit = await request("root", path + "/commit", "POST", {});
        assert.equal(commit.status, 201, await commit.clone().text());
        assert.equal((await commit.json()).state, "saved");
        assert.equal((await request("root", path + "/commit", "POST", {})).status, 200, "lost save response replays without duplication");
        assert.equal(writes, 1, "ambiguous provider write reconciles same bytes and identity");
        assert.equal((await db.select().from(quoteActivityLog)).length, eventsBefore + 1);
        const page = await json("root", serviceBase + "?type=video");
        const item = page.items.find((i: any) => i.provenance?.optimization?.sourceSha256 === binaryHash(bytes));
        assert.ok(item); assert.equal(item.playbackSupported, true);
        assert.equal(item.provenance.module, "service");
        const currentService = await db.query.operationalServices.findFirst({ where: eq(operationalServices.id, service.id) });
        assert.equal(item.provenance.optimization.uploadContext.serviceStage, currentService?.stage);
        assert.notEqual(item.provenance.optimization.sourceSha256, item.provenance.sha256);
        const row = await db.query.serviceEvidenceFiles.findFirst({ where: eq(serviceEvidenceFiles.id, item.sourceId) });
        assert.equal(row?.fileData, "");
        const quotePage = await json("root", base + "?type=video");
        assert.ok(quotePage.items.some((i: any) => i.sourceId === item.sourceId));
        const range = await request("ops", item.contentUrl.replace("/api", ""), "GET", undefined, { Range: "bytes=0-31" });
        assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 32);
        assert.equal((await request("denied", item.contentUrl.replace("/api", ""))).status, 403);
        const download = await request("ops", item.contentUrl.replace("/api", "") + "?download=1");
        assert.equal(download.status, 200);
        assert.equal(binaryHash(Buffer.from(await download.arrayBuffer())), item.provenance.sha256);
        // A quote may change stage after processing. Final save must reject it.
        const [fresh] = await db.insert(quotes).values({ fromAddress: "Origin", toAddress: "Destination", homeSize: "studio",
          serviceMode: "general_point_to_point", commercialStage: "under_review", workflowMode: "dispatch", workflowStatus: "under_review" }).returning();
        const quoteVideoBase = `/admin/quotes/${fresh.id}/dossier/review/video`;
        const quoteJob = await request("root", quoteVideoBase, "POST", { ...metadata, expectedReviewVersion: 0 });
        assert.equal(quoteJob.status, 201, await quoteJob.clone().text());
        const quotePath = `${quoteVideoBase}/${(await quoteJob.json()).jobId}`;
        assert.equal((await receive(quotePath)).status, 202);
        await ready(quotePath);
        await db.update(quotes).set({ quoteReviewVersion: 1 }).where(eq(quotes.id, fresh.id));
        assert.equal((await request("root", quotePath + "/commit", "POST", { expectedReviewVersion: 0 })).status, 409);
        assert.equal((await request("root", quotePath, "DELETE", {})).status, 200);
        assert.equal((await db.select().from(dossierEntries).where(eq(dossierEntries.quoteId, fresh.id))).length, 0);
        const opsCreate = await request("ops", videoBase, "POST", { ...metadata, key: "ab9edaa2-2f42-4eb3-bab8-7a8226223557" });
        assert.equal(opsCreate.status, 201, await opsCreate.clone().text());
        const opsPath = `${videoBase}/${(await opsCreate.json()).jobId}`;
        assert.equal((await receive(opsPath, "ops")).status, 202);
        await ready(opsPath, "ops");
        const filesBefore = (await db.select().from(serviceEvidenceFiles)).length;
        let revoked: any[] = [];
        onPut = async () => {
          onPut = undefined;
          revoked = (await pool.query(`delete from platform_role_modules where role_id=
            (select id from platform_roles where slug='dossier_ops') and module_key=$1 returning *`, [C.SERVICE_OPERATIONS_EXECUTE])).rows;
        };
        try {
          assert.equal((await request("ops", opsPath + "/commit", "POST", {})).status, 403,
            "permission revoked during private provider IO is rechecked inside final save");
          assert.equal((await db.select().from(serviceEvidenceFiles)).length, filesBefore);
        } finally {
          onPut = undefined;
          for (const row of revoked) await db.insert(platformRoleModules).values({ roleId: row.role_id, moduleKey: row.module_key });
          await request("ops", opsPath, "DELETE", {});
        }
      } finally {
        pauseDossierObjectWrites();
        await rm(directory, { recursive: true, force: true });
      }
    });
  } catch (error: any) {
    t.diagnostic(String(error?.cause?.message || error?.message));
    throw error;
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    mock.restoreAll(); await pool.end();
  }
});
