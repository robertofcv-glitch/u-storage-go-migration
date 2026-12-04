import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DossierVideoJobs, videoJobInput, type VideoJob } from "./dossierVideoJobs";
import { optimizeDossierVideo, probeOptimizationVideo } from "./dossierVideoOptimize";
import { DOSSIER_VIDEO_POLICY as P } from "@shared/dossierVideoPolicy";
import { binaryHash } from "./dossierBinaryStore";

const context = { quoteId: "private-quote", actorId: "synthetic-staff", section: "history" as const };
const key = "2b9edaa2-2f42-4eb3-bab8-7a8226223557";
function padded(bytes: Buffer) {
  const free = Buffer.alloc(11 * 1024 * 1024);
  free.writeUInt32BE(free.length); free.write("free", 4);
  return Buffer.concat([bytes, free]);
}
async function wait(job: VideoJob) {
  const end = Date.now() + 30000;
  while (job.state === "processing" && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 20));
  assert.notEqual(job.state, "processing", "bounded fixture should finish");
}
test("heavy video streams through bounded temp work and produces only consented, separately hashed output", { timeout: 90000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "video-jobs-test-")), jobs = new DossierVideoJobs(join(root, "jobs"));
  const video = join(root, "fixture.mp4");
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=40:d=1",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", video]);
  const original = await readFile(video), bytes = padded(original);
  const metadata = { fileName: "walkthrough.mp4", mimeType: "video/mp4", fileSize: bytes.length, key, consent: true };
  try {
    assert.throws(() => videoJobInput.parse({ ...metadata, consent: false }));
    assert.throws(() => videoJobInput.parse({ ...metadata, fileSize: P.inputBytes + 1 }));
    assert.equal(videoJobInput.parse({ ...metadata, fileSize: P.inputBytes }).fileSize, P.inputBytes);
    assert.throws(() => videoJobInput.parse({ ...metadata, mimeType: "video/quicktime" }));
    assert.throws(() => videoJobInput.parse({ ...metadata, sourceSha256: "browser assertion" }));
    const job = await jobs.create(context, metadata);
    assert.equal((await jobs.create(context, metadata)).jobId, job.jobId, "lost admission response reuses identity");
    assert.throws(() => jobs.get(job.jobId, { ...context, quoteId: "another-quote" }), /not found/);
    assert.throws(() => jobs.get(job.jobId, { ...context, actorId: "another-staff" }), /not found/);
    await assert.rejects(jobs.create(context, { ...metadata, fileName: "different.mp4" }), /different/);
    await jobs.receive(job, Readable.from([bytes.subarray(0, 999), bytes.subarray(999)]), String(bytes.length));
    await wait(job);
    assert.equal(job.state, "ready", job.message);
    assert.deepEqual((await readdir(job.directory)).sort(), ["output.mp4", "owner"], "no retained original variant");
    const result = await jobs.result(job);
    assert.ok(result.bytes.length < bytes.length);
    assert.equal(result.optimization.sourceSha256, binaryHash(bytes));
    assert.equal(result.optimization.resultSha256, binaryHash(result.bytes));
    assert.notEqual(result.optimization.sourceSha256, result.optimization.resultSha256);
    assert.equal(result.optimization.sourceBytes, bytes.length);
    const probe = await probeOptimizationVideo(join(job.directory, "output.mp4"), "video/mp4", AbortSignal.timeout(10000));
    assert.equal(probe.audio, true); assert.deepEqual(probe.codecs, ["h264", "aac"]);
    assert.equal(probe.video.width, 320, "small source is never upscaled");
    assert.equal(probe.video.height, 180);
    assert.equal(probe.video.avg_frame_rate, "30/1");
    assert.ok(Math.abs(probe.duration - 1) <= .25);
    assert.equal(job.state, "ready", "processing is not durable saving");
    await jobs.cancel(job);
    assert.deepEqual(await readdir(join(root, "jobs")), []);
    const retry = await jobs.create(context, metadata);
    assert.notEqual(retry.jobId, job.jobId);
    await assert.rejects(jobs.receive(retry, Readable.from([Buffer.from("broken")]), String(bytes.length)), /interrupted/);
    assert.equal(retry.state, "failed");
    assert.deepEqual(await readdir(join(root, "jobs")), []);
    const first = await jobs.create(context, metadata);
    const second = await jobs.create(context, { ...metadata, key: "3b9edaa2-2f42-4eb3-bab8-7a8226223557" });
    await assert.rejects(jobs.create(context, { ...metadata, key: "4b9edaa2-2f42-4eb3-bab8-7a8226223557" }), /capacity/);
    await jobs.cancel(first); await jobs.cancel(second);
    const interrupted = await jobs.create(context, metadata);
    const stream = new Readable({ read() { this.push(Buffer.alloc(1024)); this.destroy(new Error("connection lost")); } });
    await assert.rejects(jobs.receive(interrupted, stream, undefined));
    assert.equal(interrupted.state, "failed");
    assert.deepEqual(await readdir(join(root, "jobs")), []);
    const over = await jobs.create(context, metadata);
    await assert.rejects(jobs.receive(over, Readable.from([Buffer.alloc(bytes.length + 1)]), undefined), /declared size/);
    assert.deepEqual(await readdir(join(root, "jobs")), []);
    // Dead-owner cleanup never walks arbitrary sibling paths.
    await mkdir(join(root, "jobs", "slot-0"));
    await writeFile(join(root, "jobs", "slot-0", "owner"), "2147483647");
    await mkdir(join(root, "jobs", "committed-evidence"));
    await jobs.recover();
    assert.deepEqual(await readdir(join(root, "jobs")), ["committed-evidence"]);
    const nearMetadata = { ...metadata, fileSize: P.inputBytes, key: "5b9edaa2-2f42-4eb3-bab8-7a8226223557" };
    const near = await jobs.create(context, nearMetadata);
    const freeHeader = Buffer.alloc(8);
    freeHeader.writeUInt32BE(P.inputBytes - original.length); freeHeader.write("free", 4);
    const zeroChunk = Buffer.alloc(1024 * 1024);
    async function* sourceAtLimit() {
      yield original; yield freeHeader;
      let remaining = P.inputBytes - original.length - freeHeader.length;
      while (remaining) { const length = Math.min(remaining, zeroChunk.length); yield zeroChunk.subarray(0, length); remaining -= length; }
    }
    await jobs.receive(near, Readable.from(sourceAtLimit()), String(P.inputBytes));
    await wait(near);
    assert.equal(near.state, "ready", near.message);
    assert.equal((await jobs.result(near)).optimization.sourceBytes, P.inputBytes,
      "the real 250 MiB input boundary streams without a whole-file Buffer");
    await jobs.cancel(near);
    const noDisk = new DossierVideoJobs(join(root, "no-disk"), {
      availableBytes: async () => 0, receiveMs: 1000, processingMs: 1000,
    });
    await assert.rejects(noDisk.create(context, metadata), /disk is full/);
    assert.deepEqual(await readdir(join(root, "no-disk")), []);
    const shortBudget = new DossierVideoJobs(join(root, "timeouts"), {
      availableBytes: async () => P.reservedBytes * 2, receiveMs: 50, processingMs: 1,
    });
    const stalled = await shortBudget.create(context, metadata);
    await assert.rejects(shortBudget.receive(stalled, new Readable({ read() {} }), undefined));
    assert.equal(stalled.state, "cancelled");
    assert.deepEqual(await readdir(join(root, "timeouts")), []);
    const timedOut = await shortBudget.create(context, metadata);
    await shortBudget.receive(timedOut, Readable.from([bytes]), String(bytes.length));
    await wait(timedOut);
    assert.equal(timedOut.state, "cancelled");
    assert.deepEqual(await readdir(join(root, "timeouts")), []);
    const cancelled = await jobs.create(context, metadata);
    await jobs.receive(cancelled, Readable.from([bytes]), String(bytes.length));
    await jobs.cancel(cancelled);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(cancelled.state, "cancelled");
    assert.deepEqual(await readdir(join(root, "jobs")), ["committed-evidence"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("optimizer rejects malformed, mismatched and non-improving results; honors cancellation", { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "video-optimize-test-"));
  try {
    const input = join(root, "input.mp4"), output = join(root, "output.mp4");
    await writeFile(input, Buffer.from("not media"));
    await assert.rejects(optimizeDossierVideo(input, output, "video/mp4", 100, AbortSignal.timeout(10000)));
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=10:d=1", "-c:v", "libx264",
      "-threads", "1", input, "-y"]);
    await assert.rejects(probeOptimizationVideo(input, "video/webm", AbortSignal.timeout(10000)), /WebM/);
    await assert.rejects(optimizeDossierVideo(input, output, "video/mp4", 1, AbortSignal.timeout(10000)), /smaller copy/);
    await rm(output, { force: true });
    await assert.rejects(optimizeDossierVideo(input, output, "video/mp4", P.inputBytes, AbortSignal.abort()), /cancelled/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("optimized portrait rotation, audio and WebM source survive without upscaling", { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "video-orientation-test-"));
  try {
    const base = join(root, "base.mp4"), rotated = join(root, "rotated.mp4"), output = join(root, "out.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=1",
      "-c:v", "libx264", "-threads", "1", base]);
    execFileSync("ffmpeg", ["-v", "error", "-display_rotation:v:0", "90", "-i", base, "-c", "copy", rotated]);
    const source = await probeOptimizationVideo(rotated, "video/mp4", AbortSignal.timeout(15000));
    assert.equal(source.video.side_data_list?.[0]?.rotation, 90, "fixture contains a real display matrix");
    await optimizeDossierVideo(rotated, output, "video/mp4", P.inputBytes, AbortSignal.timeout(15000));
    const portrait = await probeOptimizationVideo(output, "video/mp4", AbortSignal.timeout(15000));
    assert.equal(portrait.video.width, 180); assert.equal(portrait.video.height, 320);
    assert.equal(portrait.video.avg_frame_rate, "10/1");
    assert.equal(portrait.audio, false);
    for (const encoder of ["libvpx", "libvpx-vp9"]) {
      const input = join(root, `${encoder}.webm`), out = join(root, `${encoder}.mp4`);
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=10:d=1",
        "-f", "lavfi", "-i", "sine=duration=1", "-c:v", encoder, "-c:a", "libopus", "-threads", "1", input]);
      const video = await optimizeDossierVideo(input, out, "video/webm", P.inputBytes, AbortSignal.timeout(15000));
      assert.deepEqual(video.codecs, ["h264", "aac"]);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("five-minute input boundary is accepted while longer timelines are rejected", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "video-duration-test-"));
  try {
    for (const seconds of [300, 301]) {
      const file = join(root, `${seconds}.mp4`);
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=s=32x32:r=1:d=${seconds}`,
        "-c:v", "libx264", "-threads", "1", file]);
      if (seconds === 300) assert.equal((await probeOptimizationVideo(file, "video/mp4", AbortSignal.timeout(10000))).duration, 300);
      else await assert.rejects(probeOptimizationVideo(file, "video/mp4", AbortSignal.timeout(10000)), /5 minutes/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
