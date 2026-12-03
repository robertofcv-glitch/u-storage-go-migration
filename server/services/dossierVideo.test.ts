import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateDossierFile } from "./dossierFiles";
import { dossierRange } from "./dossierRange";

test("video byte validation accepts decodable bounded containers, not MIME assertions or unsupported tracks", { timeout: 120_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "dossier-video-test-"));
  const file = (bytes: Buffer, mimeType = "video/mp4") => ({ fileName: "fixture", mimeType,
    fileSize: bytes.length, bytes, key: "video-fixture-key" });
  async function make(name: string, codec: string, audio?: string) {
    const output = join(directory, name);
    execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x64:r=10:d=1",
      ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=1"] : []),
      "-c:v", codec, "-pix_fmt", "yuv420p", "-threads", "1",
      ...(audio ? ["-c:a", audio] : ["-an"]), output]);
    return readFile(output);
  }
  try {
    for (const [name, codec, audio, mime] of [
      ["valid.mp4", "libx264", "aac", "video/mp4"],
      ["valid.webm", "libvpx-vp9", "libopus", "video/webm"],
      ["vp8.webm", "libvpx", "libvorbis", "video/webm"],
    ]) {
      const bytes = await make(name, codec, audio);
      const validated = await validateDossierFile(file(bytes, mime));
      assert.equal(validated.video?.contract, "dossier-video-v1");
      assert.deepEqual(validated.bytes, bytes, "validation never transcodes or replaces original bytes");
      await assert.rejects(validateDossierFile(file(bytes, mime === "video/mp4" ? "video/webm" : "video/mp4")));
      const truncated = bytes.subarray(0, Math.floor(bytes.length / 2));
      await assert.rejects(validateDossierFile(file(truncated, mime)));
    }
    const unsupported = await make("unsupported.mp4", "mpeg4");
    await assert.rejects(validateDossierFile(file(unsupported)), /unsupported video/i);
    const matroska = await make("not-webm.mkv", "libvpx");
    await assert.rejects(validateDossierFile(file(matroska, "video/webm")));
    for (const bytes of [Buffer.from("not a video"), Buffer.from("<html>video</html>"),
      Buffer.from("0000ftypisomfakevideo"), Buffer.alloc(200)]) {
      await assert.rejects(validateDossierFile(file(bytes)));
      await assert.rejects(validateDossierFile(file(bytes, "video/webm")));
    }
    await assert.rejects(validateDossierFile(file(Buffer.alloc(10 * 1024 * 1024 + 1))));
    await assert.rejects(validateDossierFile(file(Buffer.alloc(0))));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("private video ranges are single, valid and capped to 1 MiB", () => {
  const size = 10 * 1024 * 1024;
  assert.deepEqual(dossierRange("bytes=0-", size), { start: 0, end: 1024 * 1024 - 1 });
  assert.deepEqual(dossierRange("bytes=2-99999999", size), { start: 2, end: 1024 * 1024 + 1 });
  assert.deepEqual(dossierRange("bytes=-99999999", size), { start: size - 1024 * 1024, end: size - 1 });
  assert.deepEqual(dossierRange("bytes=4-15", 10), { start: 4, end: 9 });
  for (const range of ["bytes=0-1,4-5", "bytes=-", "bytes=-0", "bytes=9-3", "bytes=10485760-",
    "items=0-1", "bytes=9007199254740992-", "bytes=-9007199254740992"]) {
    assert.equal(dossierRange(range, size), null, range);
  }
});
