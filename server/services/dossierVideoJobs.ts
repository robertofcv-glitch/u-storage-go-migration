import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, writeFile, rm, stat, statfs, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { DOSSIER_VIDEO_POLICY as P } from "@shared/dossierVideoPolicy";
import { DossierError, safeDossierName } from "./dossierFiles";
import { optimizeDossierVideo } from "./dossierVideoOptimize";
import type { DossierProvenance } from "@shared/dossier";

export const videoJobInput = z.object({
  fileName: z.string().min(1).max(255), mimeType: z.enum(["video/mp4", "video/webm"]),
  fileSize: z.number().int().min(P.legacyBytes + 1).max(P.inputBytes),
  key: z.string().uuid(), expectedReviewVersion: z.number().int().nonnegative().optional(),
  consent: z.literal(true),
}).strict();
export type VideoContext = { quoteId: string; serviceId?: string; actorId: string; section: "history" | "inventory" | "summary" };
export type VideoJob = {
  jobId: string; state: "receiving" | "processing" | "ready" | "saving" | "saved" | "failed" | "cancelled";
  sourceBytes: number; resultBytes?: number; message?: string; quoteReviewVersion?: number;
  context: VideoContext; metadata: z.infer<typeof videoJobInput>; directory: string;
  abort: AbortController; created: number; receivedAt: string; sourceSha256?: string;
  video?: { contract: "dossier-video-v1"; codecs: string[] }; receiving: boolean;
  uploadContext?: NonNullable<DossierProvenance["optimization"]>["uploadContext"];
  cleanup?: Promise<void>;
  activeWork?: Promise<void>;
};
/** One slot directory per admitted job is an OS-visible lease across processes.
 * Never reclaim a live process's slot. A restart removes only dead owners' temp work.
 * No committed evidence or object-store directories exist beneath this root. */
export class DossierVideoJobs {
  private jobs = new Map<string, VideoJob>();
  private creating = false;
  constructor(private root = join(tmpdir(), "private-dossier-video-v1"), private resources = {
    async availableBytes(root: string) { const s = await statfs(root); return s.bavail * s.bsize; },
    receiveMs: P.receiveMs as number,
    processingMs: P.processingMs as number,
  }) {}
  async recover() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await chmod(this.root, 0o700);
    for (const name of await readdir(this.root)) {
      if (!/^slot-[01]$/.test(name)) continue;
      const directory = join(this.root, name);
      try {
        const owner = Number(await readFile(join(directory, "owner"), "utf8"));
        if (!Number.isSafeInteger(owner) || owner <= 0) continue;
        try { process.kill(owner, 0); } catch (e: any) {
          if (e.code === "ESRCH") await rm(directory, { recursive: true, force: true });
        }
      } catch {
        // A creator may still be writing its lease; only old incomplete leases go.
        if (Date.now() - (await stat(directory)).mtimeMs > P.lifetimeMs)
          await rm(directory, { recursive: true, force: true });
      }
    }
  }
  async create(context: VideoContext, raw: unknown) {
    const metadata = videoJobInput.parse(raw);
    const prior = [...this.jobs.values()].find(j => j.context.quoteId === context.quoteId && j.metadata.key === metadata.key);
    if (prior) {
      const { expectedReviewVersion: _priorVersion, ...priorFile } = prior.metadata;
      const { expectedReviewVersion: _nextVersion, ...nextFile } = metadata;
      if (JSON.stringify(prior.context) !== JSON.stringify(context) || JSON.stringify(priorFile) !== JSON.stringify(nextFile))
        throw new DossierError("Retry key belongs to a different upload", 409);
      if (!["failed", "cancelled"].includes(prior.state)) {
        if (prior.state === "receiving" && !prior.receiving) prior.metadata.expectedReviewVersion = metadata.expectedReviewVersion;
        return prior;
      }
      await prior.activeWork?.catch(() => undefined);
      await this.dispose(prior);
      this.jobs.delete(prior.jobId);
    }
    if (this.creating) throw new DossierError("Video admission busy; retry deliberately", 429);
    if (this.jobs.size >= 128) throw new DossierError("Video retry capacity reached; retry later", 429);
    this.creating = true;
    let directory: string | undefined;
    try {
      await this.recover();
      if (await this.resources.availableBytes(this.root) < P.reservedBytes + 64 * 1024 * 1024)
        throw new DossierError("Temporary video disk is full; retry later", 507);
      for (let slot = 0; slot < P.maxJobs; slot++) {
        const candidate = join(this.root, `slot-${slot}`);
        try { await mkdir(candidate, { mode: 0o700 }); directory = candidate; break; }
        catch (e: any) { if (e.code !== "EEXIST") throw e; }
      }
      if (!directory) throw new DossierError("Video capacity reached (two jobs); retry later", 429);
      await writeFile(join(directory, "owner"), String(process.pid), { mode: 0o600, flag: "wx" });
      const job: VideoJob = { jobId: randomUUID(), state: "receiving", sourceBytes: metadata.fileSize, context,
        metadata, directory, abort: new AbortController(), created: Date.now(), receivedAt: new Date().toISOString(), receiving: false };
      this.jobs.set(job.jobId, job);
      const expire = () => {
        if (job.state === "saving") { setTimeout(expire, 60_000).unref(); return; }
        const working = job.state === "processing" || job.receiving && job.state === "receiving";
        job.abort.abort();
        if (!working) void this.dispose(job);
        else void job.activeWork?.catch(() => undefined).then(() => this.dispose(job));
        this.jobs.delete(job.jobId);
      };
      const expiry = setTimeout(expire, P.lifetimeMs);
      expiry.unref();
      return job;
    } catch (error) { if (directory) await rm(directory, { recursive: true, force: true }); throw error; }
    finally { this.creating = false; }
  }
  get(id: string, context: VideoContext) {
    const job = this.jobs.get(id);
    if (!job || JSON.stringify(job.context) !== JSON.stringify(context)) throw new DossierError("Video upload not found; select the original and retry", 404);
    return job;
  }
  public(job: VideoJob) {
    return { jobId: job.jobId, state: job.state, sourceBytes: job.sourceBytes,
      resultBytes: job.resultBytes, message: job.message, quoteReviewVersion: job.quoteReviewVersion };
  }
  async receive(job: VideoJob, stream: Readable, contentLength: string | undefined) {
    if (job.state !== "receiving" || job.receiving) throw new DossierError("Video receipt already started", 409);
    if (contentLength && Number(contentLength) !== job.sourceBytes) throw new DossierError("Video size does not match", 400);
    job.receiving = true;
    job.receivedAt = new Date().toISOString();
    const hash = createHash("sha256"); let bytes = 0;
    const timer = setTimeout(() => job.abort.abort(), this.resources.receiveMs);
    try {
      job.activeWork = pipeline(stream, new Transform({ transform(chunk, _enc, done) {
        bytes += chunk.length;
        if (bytes > job.sourceBytes || bytes > P.inputBytes) return done(new Error("Video exceeds declared size"));
        hash.update(chunk); done(null, chunk);
      } }), createWriteStream(join(job.directory, "input"), { flags: "wx", mode: 0o600 }), { signal: job.abort.signal });
      await job.activeWork;
      if (job.abort.signal.aborted) throw new Error("Video upload cancelled");
      if (bytes !== job.sourceBytes) throw new Error("Video receipt interrupted; retry the original");
      job.sourceSha256 = hash.digest("hex");
      job.state = "processing";
      job.activeWork = this.process(job);
    } catch (error) { await this.fail(job, error); throw new DossierError(job.message!, 400); }
    finally { clearTimeout(timer); }
  }
  private async process(job: VideoJob) {
    const timer = setTimeout(() => job.abort.abort(), this.resources.processingMs);
    try {
      job.video = await optimizeDossierVideo(join(job.directory, "input"), join(job.directory, "output.mp4"),
        job.metadata.mimeType, job.sourceBytes, job.abort.signal);
      if (job.abort.signal.aborted) throw new Error("Video cancelled");
      job.resultBytes = (await stat(join(job.directory, "output.mp4"))).size;
      // Original is temporary only; never retained as a durable variant.
      await rm(join(job.directory, "input"), { force: true });
      if (job.abort.signal.aborted) throw new Error("Video cancelled");
      job.state = "ready";
    } catch (error) { await this.fail(job, error); }
    finally { clearTimeout(timer); }
  }
  private async fail(job: VideoJob, error: unknown) {
    job.state = job.abort.signal.aborted ? "cancelled" : "failed";
    job.message = (error as NodeJS.ErrnoException)?.code === "ENOSPC" ? "Temporary disk full; retry later"
      : error instanceof Error ? error.message : "Video processing failed; retry deliberately";
    await this.dispose(job);
  }
  async cancel(job: VideoJob) {
    if (job.state === "saved") return;
    if (job.state === "saving") throw new DossierError("Save has started; check the dossier before retrying", 409);
    job.state = "cancelled"; job.abort.abort();
    await job.activeWork?.catch(() => undefined);
    await this.dispose(job);
  }
  async result(job: VideoJob) {
    if (job.state !== "ready" || !job.video || !job.sourceSha256) throw new DossierError("Video is not ready", 409);
    const bytes = await readFile(join(job.directory, "output.mp4"));
    if (bytes.length !== job.resultBytes || bytes.length > P.outputBytes) throw new DossierError("Optimized result changed", 409);
    return { fileName: safeDossierName(job.metadata.fileName.replace(/\.(mp4|webm)$/i, "") + ".optimized.mp4"),
      mimeType: "video/mp4", fileSize: bytes.length, bytes, key: job.metadata.key,
      expectedReviewVersion: job.metadata.expectedReviewVersion, video: job.video,
      optimization: { profile: P.profile, sourceBytes: job.sourceBytes, sourceSha256: job.sourceSha256,
        resultBytes: bytes.length, resultSha256: createHash("sha256").update(bytes).digest("hex"), consent: true as const,
        receivedAt: job.receivedAt, sourceFileName: safeDossierName(job.metadata.fileName), sourceMime: job.metadata.mimeType,
        uploadContext: job.uploadContext } };
  }
  async dispose(job: VideoJob) {
    // A late expiry/cancel for an old job must never delete a reused slot.
    job.cleanup ||= rm(job.directory, { recursive: true, force: true });
    await job.cleanup;
  }
}
export const dossierVideoJobs = new DossierVideoJobs();
// Local temporary work only; never reads, provisions or cleans an object store.
void dossierVideoJobs.recover().catch(() => undefined);
