import { Router, raw, json } from "express";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { dossierThumbnail } from "./services/dossierThumbnails";
import { readDossierBinary } from "./services/dossierBinaryPersistence";
import { db } from "./db";
import { operationalServices, quotes } from "@shared/schema";
import type { DossierItem, DossierPage } from "@shared/dossier";
import { requireAdmin, getCallerUserId, requireAdminPermission } from "./authMiddleware";
import { requireQuoteViewing } from "./quoteViewingAccess";
import { canReadServices, hasPlatformPermission, PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import { privateHeaders } from "./tokuRouter";
import { dossierReady, uploadDossierFile, checkDossierVideoAuthority, saveOptimizedDossierVideo } from "./services/dossier";
import { dossierVideoJobs, videoJobInput, type VideoContext } from "./services/dossierVideoJobs";
import { dossierVideoReadiness } from "./services/dossierVideoReadiness";
import { DossierError, safeDossierName } from "./services/dossierFiles";
import { SALES_SECTIONS } from "@shared/sectionPermissions";
import { binaryHash } from "./services/dossierBinaryStore";
import { dossierRange } from "./services/dossierRange";

const query = z.object({
  kind: z.enum(["files", "documents"]).optional(), type: z.enum(["image", "video", "document", "other"]).optional(),
  module: z.enum(["quote", "service"]).optional(), stage: z.string().max(100).optional(),
  origin: z.string().max(500).optional(),
  section: z.enum(["history", "inventory", "preview", "summary"]).optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
const errorResponse = (res: any, e: unknown) => {
  const status = e instanceof z.ZodError ? 400 : e instanceof DossierError ? e.status : 503;
  return res.status(status).json({ code: status === 503 ? "DOSSIER_UNAVAILABLE" : "DOSSIER_REQUEST_FAILED",
    message: e instanceof DossierError ? e.message : status === 400 ? "Invalid file request" : "File storage is unavailable; please retry" });
};
let activeBinaryUploads = 0;
function binaryCapacity(req: any, res: any, next: any) {
  if (!req.is("application/octet-stream")) return next();
  if (activeBinaryUploads >= 4) return res.status(429).json({ message: "Upload capacity reached; retry this file" });
  activeBinaryUploads++;
  let released = false;
  const release = () => { if (!released) { released = true; activeBinaryUploads--; } };
  res.once("finish", release); res.once("close", release);
  next();
}
function dossierCsrf(req: any, res: any, next: any) {
  try {
    const origin = req.get("origin");
    if (!origin || new URL(origin).host !== req.get("host") || req.get("sec-fetch-site") === "cross-site" ||
      !(req.is("application/json") || req.is("application/octet-stream") && req.get("X-Dossier-Metadata")))
      throw new Error();
    next();
  } catch { res.status(403).json({ message: "Origen inválido / Invalid origin" }); }
}
function rights(req: any) {
  const p = req.platformAdminAccess?.effectivePermissions || [];
  return { service: canReadServices(p),
    quote: hasPlatformPermission(p, SALES_SECTIONS.quotes),
    offers: hasPlatformPermission(p, SALES_SECTIONS.quotes) && hasPlatformPermission(p, "module:quotes") &&
      hasPlatformPermission(p, "action:quotes:manage"),
    uploadQuote: hasPlatformPermission(p, "action:quotes:manage"),
    uploadService: [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_CX_PREPARE, C.SERVICE_OPERATIONS_EXECUTE].some(c => hasPlatformPermission(p, c)) };
}
/** Reuse the exact existing guards after provider IO, without writing an early
 * response from inside the short durable-save transaction. */
function verifyMiddleware(guard: any, req: any): Promise<void> {
  return new Promise((resolve, reject) => {
    const response: any = {
      statusCode: 403,
      set() { return response; },
      status(code: number) { response.statusCode = code; return response; },
      json(body: any) { reject(new DossierError(body?.message || "Upload authority changed", response.statusCode)); return response; },
    };
    Promise.resolve(guard(req, response, (error?: unknown) => error ? reject(error) : resolve())).catch(reject);
  });
}
/** Server-owned source registry: no dynamic table/column or external URL from a caller. */
async function sources(quoteId: string, req: any) {
  const access = rights(req), ready = await dossierReady();
  const unavailable: string[] = ready ? [] : ["dossier_storage"];
  const denied: string[] = [];
  const failed: string[] = [];
  const definitions = [
    { name: "intake", table: "quote_intake_attachments", allowed: true,
      select: sql`id, file_name, mime_type, file_size, created_at, null::integer as version,
        null::text as document_state, uploaded_by as historical_actor_id` },
    { name: "service_file", table: "service_evidence_files", allowed: access.service,
      select: sql`id, file_name, mime_type, file_size, created_at, null::integer as version,
        null::text as document_state, null::varchar as historical_actor_id` },
     { name: "legacy_pdf", table: "quote_documents", allowed: access.quote,
      select: sql`id, file_name, coalesce(mime_type,'application/pdf') as mime_type, file_size, generated_at as created_at,
        version, 'historical_pdf'::text as document_state, null::varchar as historical_actor_id` },
    { name: "final_offer", table: "quote_offer_revisions", allowed: access.offers,
      select: sql`o.id, ('Oferta_v' || o.version || '.pdf')::text as file_name, 'application/pdf'::text as mime_type,
        null::integer as file_size, o.prepared_at as created_at, o.version,
        case when s.payment_binding is not null then 'prepared_original'
          when s.accepted_at is not null then 'sent' else s.delivery_state end as document_state,
        null::varchar as historical_actor_id` },
    { name: "final_offer_bound", table: "quote_offer_revisions", allowed: access.offers,
      select: sql`o.id, ('Oferta_v' || o.version || '_pago.pdf')::text as file_name, 'application/pdf'::text as mime_type,
        null::integer as file_size, null::timestamp as created_at, o.version,
        case when s.accepted_at is not null then 'sent' else s.delivery_state end as document_state,
        null::varchar as historical_actor_id` },
  ];
  const parts: any[] = [];
  for (const source of definitions) {
    if (!source.allowed) { denied.push(source.name); continue; }
    const exists = await db.execute(sql`select to_regclass(${`public.${source.table}`}) is not null as ready`);
    if (!exists.rows[0]?.ready) { unavailable.push(source.name); continue; }
    if (source.name.startsWith("final_offer")) {
      const state = await db.execute(sql`select to_regclass('public.quote_final_offer_states') is not null as ready`);
      if (!state.rows[0]?.ready) { unavailable.push(source.name); continue; }
      const part = sql`select ${sql.raw("'" + source.name + "'")}::text as source, ${source.select}
        from quote_offer_revisions o inner join quote_final_offer_states s on s.offer_revision_id=o.id
        where o.quote_id=${quoteId} and o.snapshot is not null
        ${source.name === "final_offer_bound" ? sql`and s.payment_binding->>'pdfEs' is not null` : sql``}`;
      try { await db.execute(sql`select * from (${part}) probe limit 0`); parts.push(part); }
      catch { failed.push(source.name); }
    } else {
      const part = sql`select ${sql.raw("'" + source.name + "'")}::text as source, ${source.select}
        from ${sql.identifier(source.table)} where quote_id=${quoteId}`;
      try { await db.execute(sql`select * from (${part}) probe limit 0`); parts.push(part); }
      catch { failed.push(source.name); }
    }
  }
  return { ready, unavailable, denied, failed, parts };
}
export function dossierRouter() {
  const r = Router();
  const paths = ["/admin/quotes/:quoteId/dossier", "/admin/services/:serviceId/dossier"];
  for (const base of paths) {
    r.use(base, privateHeaders, requireAdmin, async (req: any, res, next) => {
      try {
        if (req.params.serviceId) {
           if (!rights(req).service) return res.status(403).json({ message: "Service read access required" });
          const [service] = await db.select({ quoteId: operationalServices.quoteId })
            .from(operationalServices).where(eq(operationalServices.id, req.params.serviceId)).limit(1);
          if (!service) return res.status(404).json({ message: "Service not found" });
          req.params.quoteId = service.quoteId;
          req.dossierServiceId = req.params.serviceId;
           req.dossierQuoteId = service.quoteId;
           // Service authority is independent of Commercial and inbox access.
           // Original restricted document sources are still checked separately.
           return next();
        }
        req.dossierQuoteId = req.params.quoteId;
        await requireQuoteViewing(req, res, () => {
          if (req.dossierServiceId && !rights(req).service)
            return res.status(403).json({ message: "Service read access required" });
          next();
        });
      } catch (e) { errorResponse(res, e); }
    });
    r.get(base, async (req: any, res) => {
      try {
        const filters = query.parse(req.query), quoteId = req.dossierQuoteId;
        const { ready, unavailable, denied, failed, parts } = await sources(quoteId, req);
        const q = await db.query.quotes.findFirst({ where: eq(quotes.id, quoteId) });
        const service = await db.query.operationalServices.findFirst({ where: eq(operationalServices.quoteId, quoteId) });
        const access = rights(req);
        const canUpload = ready && (req.dossierServiceId ? access.uploadService :
          access.uploadQuote && !service && (q?.isPartial || q?.commercialStage === "under_review"));
        let items: DossierItem[] = [];
        if (parts.length) {
          const provenance = ready ? sql`d.provenance` : sql`null::jsonb`;
          const clauses = [sql`true`];
          if (filters.kind) clauses.push(filters.kind === "documents" ? sql`f.source in ('legacy_pdf','final_offer','final_offer_bound')` : sql`f.source not in ('legacy_pdf','final_offer','final_offer_bound')`);
           if (filters.type === "image") clauses.push(sql`f.mime_type in ('image/png','image/jpeg','image/webp')`);
           if (filters.type === "video") clauses.push(sql`f.mime_type like 'video/%'`);
           const documents = sql`f.mime_type in ('application/pdf','text/plain','text/csv',
             'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
             'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')`;
           if (filters.type === "document") clauses.push(documents);
           if (filters.type === "other") clauses.push(sql`f.mime_type not in ('image/png','image/jpeg','image/webp') and f.mime_type not like 'video/%' and not (${documents})`);
          if (filters.module) clauses.push(sql`${provenance}->>'module' = ${filters.module}`);
          if (filters.origin) clauses.push(sql`${provenance}->>'materialOrigin' = ${filters.origin}`);
          if (filters.stage) clauses.push(sql`(${provenance}->>'commercialStage' = ${filters.stage} or ${provenance}->>'serviceStage' = ${filters.stage})`);
          if (filters.section) clauses.push(sql`${provenance}->>'section' = ${filters.section}`);
          const result = await db.execute(sql`select f.*, ${provenance} as provenance
            from (${sql.join(parts, sql` union all `)}) f
            ${ready ? sql`left join dossier_entries d on d.source=f.source and d.source_id=f.id and d.quote_id=${quoteId}` : sql``}
            where ${sql.join(clauses, sql` and `)} order by f.created_at desc nulls last, f.source, f.id
            limit ${filters.limit + 1} offset ${filters.offset}`);
          items = result.rows.map((row: any) => {
            const contentUrl = `${req.baseUrl || "/api"}${req.path}/${row.source}/${encodeURIComponent(row.id)}/content`;
            return { id: `${row.source}:${row.id}`, source: row.source, sourceId: row.id,
              fileName: row.file_name, mimeType: row.mime_type, fileSize: row.file_size ?? row.provenance?.byteSize ?? null,
              createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
              version: row.version, documentState: row.document_state, provenance: row.provenance,
              historicalActorId: row.historical_actor_id, contentUrl,
               playbackSupported: ["video/mp4", "video/webm"].includes(row.mime_type) &&
                 row.provenance?.video?.contract === "dossier-video-v1" && row.provenance?.verifiedMime === row.mime_type,
              thumbnailUrl: ["image/png", "image/jpeg", "image/webp"].includes(row.mime_type) ? contentUrl + "?thumbnail=1" : null };
          });
        }
        const page: DossierPage = { items: items.slice(0, filters.limit), unavailable, denied, failed, canUpload: !!canUpload,
          nextOffset: items.length > filters.limit ? filters.offset + filters.limit : null, quoteReviewVersion: q?.quoteReviewVersion || 0,
          ...(canUpload ? { videoUpload: await dossierVideoReadiness() } : {}) };
        res.json(page);
      } catch (e) { errorResponse(res, e); }
    });
    const upload = (section: "history" | "inventory" | "summary") => async (req: any, res: any) => {
      try {
        const access = rights(req);
        if (!(req.dossierServiceId ? access.uploadService : access.uploadQuote))
          return res.status(403).json({ message: "File upload authority required" });
        // Preserve the existing quote action boundary and audit evidence.
        let body = req.body;
        if (req.is("application/octet-stream")) {
          try {
            const header = req.get("X-Dossier-Metadata");
            if (!header || header.length > 4096 || !Buffer.isBuffer(req.body)) throw new Error();
            body = { ...JSON.parse(decodeURIComponent(header)), bytes: req.body };
          } catch { throw new DossierError("Invalid binary upload metadata", 400); }
        }
        const run = async () => res.status(201).json(await uploadDossierFile({
          quoteId: req.dossierQuoteId, serviceId: req.dossierServiceId,
          actorId: getCallerUserId(req)!, section, body }));
        if (!req.dossierServiceId) return requireAdminPermission("canManageQuotes")(req, res, () => { void run().catch(e => errorResponse(res, e)); });
        await run();
      } catch (e) { errorResponse(res, e); }
    };
    const binaryBody = raw({ type: "application/octet-stream", limit: 10 * 1024 * 1024 });
    r.post(base, dossierCsrf, binaryCapacity, binaryBody, upload("history"));
    if (!base.includes("services")) r.post(base + "/review", dossierCsrf, binaryCapacity, binaryBody, upload("inventory"));
    if (!base.includes("services")) r.post(base + "/summary", dossierCsrf, binaryCapacity, binaryBody, upload("summary"));
    for (const section of (base.includes("services") ? ["history"] : ["history", "inventory", "summary"]) as Array<"history" | "inventory" | "summary">) {
      const videoBase = base + (section === "inventory" ? "/review" : section === "summary" ? "/summary" : "") + "/video";
      const context = (req: any): VideoContext => ({ quoteId: req.dossierQuoteId, serviceId: req.dossierServiceId,
        actorId: getCallerUserId(req)!, section });
      const uploadAuthority = (req: any, res: any, next: any) => {
        const access = rights(req);
        if (!(req.dossierServiceId ? access.uploadService : access.uploadQuote)) return res.status(403).json({ message: "File upload authority required" });
        if (!req.dossierServiceId) return requireAdminPermission("canManageQuotes")(req, res, next);
        next();
      };
      r.post(videoBase, dossierCsrf, uploadAuthority, json({ limit: "4kb" }), async (req: any, res) => {
        try {
          const metadata = videoJobInput.parse(req.body);
          if (!(await dossierVideoReadiness()).enabled) throw new DossierError("Large-video private storage is not enabled", 503);
          const uploadContext = await checkDossierVideoAuthority({ ...context(req), expectedReviewVersion: metadata.expectedReviewVersion });
          const job = await dossierVideoJobs.create(context(req), metadata);
          job.uploadContext ||= uploadContext;
          res.status(201).json(dossierVideoJobs.public(job));
        } catch (e) { errorResponse(res, e); }
      });
      r.get(videoBase + "/:jobId", uploadAuthority, (req: any, res) => {
        try { res.json(dossierVideoJobs.public(dossierVideoJobs.get(req.params.jobId, context(req)))); }
        catch (e) { errorResponse(res, e); }
      });
      r.put(videoBase + "/:jobId", dossierCsrf, uploadAuthority, async (req: any, res) => {
        try {
          const job = dossierVideoJobs.get(req.params.jobId, context(req));
          if (!req.is("application/octet-stream")) throw new DossierError("Binary video body required", 415);
          if (!(await dossierVideoReadiness()).enabled) throw new DossierError("Large-video private storage is not enabled", 503);
          await checkDossierVideoAuthority({ ...context(req), expectedReviewVersion: job.metadata.expectedReviewVersion });
          await dossierVideoJobs.receive(job, req, req.get("content-length"));
          res.status(202).json(dossierVideoJobs.public(job));
        } catch (e) { if (!res.destroyed) errorResponse(res, e); }
      });
      r.delete(videoBase + "/:jobId", dossierCsrf, uploadAuthority, async (req: any, res) => {
        try {
          const job = dossierVideoJobs.get(req.params.jobId, context(req));
          await dossierVideoJobs.cancel(job);
          res.json(dossierVideoJobs.public(job));
        } catch (e) { errorResponse(res, e); }
      });
      r.post(videoBase + "/:jobId/commit", dossierCsrf, uploadAuthority, json({ limit: "4kb" }), async (req: any, res) => {
        let job: ReturnType<typeof dossierVideoJobs.get> | undefined;
        let claimed = false;
        try {
          job = dossierVideoJobs.get(req.params.jobId, context(req));
          if (job.state === "saved") return res.json(dossierVideoJobs.public(job));
          const { expectedReviewVersion } = z.object({ expectedReviewVersion: z.number().int().nonnegative().optional() }).strict().parse(req.body);
          if (!(await dossierVideoReadiness()).enabled) throw new DossierError("Large-video private storage is not enabled", 503);
          await checkDossierVideoAuthority({ ...context(req), expectedReviewVersion });
          // Claim synchronously before awaiting result IO to exclude two commits.
          if (job.state !== "ready") throw new DossierError("Video is not ready to save", 409);
          const resultPromise = dossierVideoJobs.result(job);
          job.state = "saving"; claimed = true;
          const file = await resultPromise;
          const result = await saveOptimizedDossierVideo({ ...context(req), reauthorize: async () => {
            await verifyMiddleware(requireAdmin, req);
            if (req.dossierServiceId && !rights(req).service) throw new DossierError("Service read access required", 403);
            if (!req.dossierServiceId) await verifyMiddleware(requireQuoteViewing, req);
            await verifyMiddleware(uploadAuthority, req);
          } }, { ...file, expectedReviewVersion });
          job.state = "saved"; job.quoteReviewVersion = result.quoteReviewVersion;
          await dossierVideoJobs.dispose(job);
          res.status(201).json(dossierVideoJobs.public(job));
        } catch (e) {
          if (claimed && job?.state === "saving") job.state = "ready";
          errorResponse(res, e);
        }
      });
    }
    r.get(base + "/:source/:sourceId/content", async (req: any, res) => {
      try {
        const { source, sourceId } = req.params, quoteId = req.dossierQuoteId, access = rights(req);
         if (source === "service_file" && !access.service || source === "legacy_pdf" && !access.quote ||
           source.startsWith("final_offer") && !access.offers)
          return res.status(403).json({ message: "Source access denied" });
        const definitions: Record<string, { table: string; data: string }> = {
          intake: { table: "quote_intake_attachments", data: "file_data" },
          service_file: { table: "service_evidence_files", data: "file_data" },
          legacy_pdf: { table: "quote_documents", data: "pdf_data" },
        };
        let row: any;
        if (source === "final_offer" || source === "final_offer_bound") {
          row = (await db.execute(sql`select ${source === "final_offer_bound" ? sql`s.payment_binding->>'pdfEs'` : sql`s.pdf_es`} as data, 'application/pdf'::text as mime_type,
            ('Oferta_v' || o.version || '.pdf')::text as file_name from quote_offer_revisions o
            inner join quote_final_offer_states s on s.offer_revision_id=o.id
            where o.id=${sourceId} and o.quote_id=${quoteId} and o.snapshot is not null`)).rows[0];
        } else {
          const def = definitions[source];
          if (!def) return res.sendStatus(404);
          row = (await db.execute(sql`select ${sql.identifier(def.data)} as data, mime_type, file_name
            from ${sql.identifier(def.table)} where id=${sourceId} and quote_id=${quoteId}
            ${source === "intake" ? sql`and status='ready'` : sql``}`)).rows[0];
        }
        if (!row) return res.sendStatus(404);
        const original = await readDossierBinary({ quoteId, source, sourceId, legacyData: row.data });
        if (!original) return res.status(410).json({ message: "Original file is unavailable" });
        let bytes: Buffer = original;
        let mime = row.mime_type || "application/octet-stream";
        const image = ["image/png", "image/jpeg", "image/webp"].includes(mime);
         const video = ["video/mp4", "video/webm"].includes(mime);
         let playable = false;
         if (video && await dossierReady()) {
           const evidence: any = (await db.execute(sql`select provenance from dossier_entries
             where quote_id=${quoteId} and source=${source} and source_id=${sourceId}`)).rows[0]?.provenance;
           playable = evidence?.video?.contract === "dossier-video-v1" && evidence?.verifiedMime === mime &&
             evidence?.byteSize === bytes.length && evidence?.sha256 === binaryHash(bytes);
         }
        if (req.query.thumbnail) {
          if (!image) return res.sendStatus(415);
          const signature = mime === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
            : mime === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
          if (!signature) return res.sendStatus(415);
          bytes = await dossierThumbnail(`${quoteId}:${source}:${sourceId}`, bytes);
          mime = "image/jpeg";
        }
        res.set({ "Content-Type": mime, "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
           "Content-Disposition": `${req.query.download || !image && mime !== "application/pdf" && !playable ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeDossierName(row.file_name))}` });
         if (video && !playable) res.type("application/octet-stream");
         if (playable && !req.query.download) {
           res.set("Accept-Ranges", "bytes");
           const rangeHeader = req.get("range");
           if (rangeHeader) {
             const range = dossierRange(rangeHeader, bytes.length);
             if (!range) return res.status(416).set("Content-Range", `bytes */${bytes.length}`).end();
             res.status(206).set("Content-Range", `bytes ${range.start}-${range.end}/${bytes.length}`);
             bytes = bytes.subarray(range.start, range.end + 1);
           }
         }
         res.set("Content-Length", String(bytes.length));
        res.send(bytes);
      } catch (e) { errorResponse(res, e); }
    });
  }
  r.use((error: any, _req: any, res: any, next: any) => {
    if (error?.type === "entity.too.large") return res.status(413).json({ message: "File exceeds 10 MB" });
    next(error);
  });
  return r;
}
