import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import PDFDocument from "pdfkit";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getInventoryUploadKind, INVENTORY_UPLOAD_LIMIT_MB } from "../../shared/inventoryUpload";
import {
  prepareInventoryImage, prepareInventoryAudio, extractInventoryVideoFrames,
  extractInventoryDocumentText, analyzeInventoryVideoFrames, MediaProcessingError,
} from "./inventoryMediaService";
import { createAiClient } from "../aiProvider";
import { isInventoryParserResponse } from "../aiContracts";

function samplePdf(): Promise<Buffer> {
  return new Promise(resolve => {
    const doc = new PDFDocument();
    const buffers: Buffer[] = [];
    doc.on("data", buffer => buffers.push(buffer));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.text("Moving inventory\n2 chairs\n1 sofa");
    doc.end();
  });
}

describe("inventory upload contracts", () => {
  it("distinguishes WebM video from voice notes and supports voice codecs", () => {
    assert.equal(getInventoryUploadKind("room.WEBM", "video/webm"), "video");
    assert.equal(getInventoryUploadKind("voice.webm", "audio/webm"), "audio");
    assert.equal(getInventoryUploadKind("voice.opus", "audio/ogg"), "audio");
    assert.equal(getInventoryUploadKind("voice.mp4", "audio/mp4"), "audio");
    assert.equal(getInventoryUploadKind("voice.flac"), "audio");
    assert.equal(getInventoryUploadKind("sample.exe"), null);
    assert.equal(INVENTORY_UPLOAD_LIMIT_MB.video, 25);
    assert.equal(INVENTORY_UPLOAD_LIMIT_MB.image, 10);
  });

  it("normalizes images into bounded JPEGs for both AI providers", async () => {
    const png = await sharp({ create: { width: 2048, height: 1024, channels: 4, background: "#4477aa" } }).png().toBuffer();
    const jpeg = await prepareInventoryImage(png);
    const metadata = await sharp(jpeg).metadata();
    assert.equal(metadata.format, "jpeg");
    assert.equal(metadata.width, 1536);
    assert.equal(metadata.height, 768);
    let checkedImage = false;
    const client = createAiClient({
      env: {},
      anthropicTransport: async request => {
        const messages = request.body.messages as any[];
        const source = messages[0].content[1].source;
        assert.equal(source.type, "base64");
        assert.equal(source.media_type, "image/jpeg");
        assert.equal(source.data, jpeg.toString("base64"));
        checkedImage = true;
        return { content: [{ type: "text", text: '[{"name":"Chair","quantity":1}]' }], stop_reason: "end_turn" };
      },
    });
    const result = await client.chat.completions.create({
      messages: [{ role: "user", content: [
        { type: "text", text: "List visible moving items." },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}` } },
      ] }],
      jsonArray: true, validateJson: isInventoryParserResponse,
    });
    assert.equal(checkedImage, true);
    assert.equal(JSON.parse(result.choices[0].message.content)[0].name, "Chair");
  });

  it("rejects invalid image bytes instead of sending them as JPEG", async () => {
    await assert.rejects(() => prepareInventoryImage(Buffer.from("not an image")),
      (error: unknown) => error instanceof MediaProcessingError && error.code === "INVALID_IMAGE");
  });

  it("reads text PDFs using the installed parser interface", async () => {
    const text = await extractInventoryDocumentText(await samplePdf(), ".pdf");
    assert.match(text, /2 chairs/);
    assert.match(text, /1 sofa/);
  });

  it("reads plain text without modifying quantities", async () => {
    assert.equal(await extractInventoryDocumentText(Buffer.from("2 chairs\n1 sofa"), ".txt"), "2 chairs\n1 sofa");
  });

  it("does not mistake PDF page-number separators for inventory text", async () => {
    const blank = await new Promise<Buffer>(resolve => {
      const doc = new PDFDocument();
      const chunks: Buffer[] = [];
      doc.on("data", chunk => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.end();
    });
    assert.equal((await extractInventoryDocumentText(blank, ".pdf")).trim(), "");
  });

  it("reads a minimal Word inventory document", async () => {
    // Synthetic OpenXML ZIP with two paragraphs; no customer content.
    const document = Buffer.from("UEsDBAoAAAAIAK2ZR13mdcR+0gAAAIsBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2QvVLDMAzHX8XnlasVGBh6SToAKzD0BXSOkvjw11luad++Sls6cIVR+n/8ZLebQ/BqT4Vdip1+NI3e9O32mImVKJE7Pdea1wBsZwrIJmWKooypBKwylgky2i+cCJ6a5hlsipViXdWlQ/ftK42481W9HWR9oRTyrNXLxbiwOo05e2exig77OPyirK4EI8mzh2eX+UEMGu4SFuVvwDX3Ic8ubiD1iaW+YxAXfKcywJDsLkjS/F9z5840js7SLb+05ZIsMbs4BW9uSkAXf+6H83f3J1BLAwQKAAAAAACtmUddAAAAAAAAAAAAAAAABgAAAF9yZWxzL1BLAwQKAAAACACtmUddXzOVUpUAAAAHAQAACwAAAF9yZWxzLy5yZWxzjc87DsIwDAbgq0Q+QJ0yMKCmXVi6Ii4QJW5T0TzkhNftycBAEQOjf//6LHfDw6/iRpyXGBS0jYSh70606lKD7JaURW2ErMCVkg6I2TjyOjcxUaibKbLXpY48Y9LmomfCnZR75E8DtqYYrQIebQvi/Ez0jx2naTF0jObqKZQfJ74aVdY8U1Fwj2zRvuOmsoB9h5sX+xdQSwMECgAAAAAArZlHXQAAAAAAAAAAAAAAAAUAAAB3b3JkL1BLAwQKAAAACACtmUddHfF2b4oAAADWAAAAEQAAAHdvcmQvZG9jdW1lbnQueG1sbY5RCsMgEESvIh4gm+SjH5KYs1hjohBd2bVNe/tqoRRKf94wzDDMtDziIe6OOGCa5dD1ctHTqVa0t+hSETVOrM5Z+lKyAmDrXTTcYXapZhtSNKVa2uFEWjOhdcwh7fGAse8vEE1Isk1ecX02zQ3UUPQorDeBeILmGunN/FscBONm/tTgMwzf0/oFUEsBAhQACgAAAAgArZlHXeZ1xH7SAAAAiwEAABMAAAAAAAAAAAAAAAAAAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAAKAAAAAACtmUddAAAAAAAAAAAAAAAABgAAAAAAAAAAABAAAAADAQAAX3JlbHMvUEsBAhQACgAAAAgArZlHXV8zlVKVAAAABwEAAAsAAAAAAAAAAAAAAAAAJwEAAF9yZWxzLy5yZWxzUEsBAhQACgAAAAAArZlHXQAAAAAAAAAAAAAAAAUAAAAAAAAAAAAQAAAA5QEAAHdvcmQvUEsBAhQACgAAAAgArZlHXR3xdm+KAAAA1gAAABEAAAAAAAAAAAAAAAAACAIAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAAFAAUAIAEAAMECAAAAAA==", "base64");
    const text = await extractInventoryDocumentText(document, ".docx");
    assert.match(text, /2 chairs/);
    assert.match(text, /1 sofa/);
  });

  it("rejects unsupported or corrupted documents", async () => {
    await assert.rejects(() => extractInventoryDocumentText(Buffer.from("invalid"), ".pdf"));
    await assert.rejects(() => extractInventoryDocumentText(Buffer.from("invalid"), ".docx"));
    await assert.rejects(() => extractInventoryDocumentText(Buffer.from("invalid"), ".exe"));
  });
});

describe("real local audio/video processing", () => {
  it("converts WAV, Ogg/Opus, WebM voice and AAC to supported MP3", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-test-audio-"));
    try {
      for (const [extension, codec] of [["wav", "pcm_s16le"], ["ogg", "libopus"], ["webm", "libopus"], ["aac", "aac"]]) {
        const input = join(dir, `voice.${extension}`);
        execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", codec, input]);
        const output = await prepareInventoryAudio(await readFile(input));
        const mp3 = join(dir, `converted-${extension}.mp3`);
        await import("node:fs/promises").then(fs => fs.writeFile(mp3, output));
        const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "json", mp3], { encoding: "utf8" }));
        assert.equal(probe.streams[0].codec_name, "mp3");
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("samples the end of a video longer than the old first-30-second window", async () => {
    const dir = await mkdtemp(join(tmpdir(), "media-test-video-"));
    try {
      const input = join(dir, "room.mp4");
      execFileSync("ffmpeg", ["-nostdin", "-v", "error",
        "-f", "lavfi", "-i", "color=red:s=96x64:r=2:d=35",
        "-f", "lavfi", "-i", "color=blue:s=96x64:r=2:d=5",
        "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", input]);
      const frames = await extractInventoryVideoFrames(await readFile(input));
      assert.equal(frames.length, 10);
      const first = await sharp(frames[0]).stats();
      const last = await sharp(frames[9]).stats();
      assert.ok(first.channels[0].mean > first.channels[2].mean);
      assert.ok(last.channels[2].mean > last.channels[0].mean);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("rejects broken media and removes temporary directories", async () => {
    const before = (await readdir(tmpdir())).filter(name => /^inventory-(audio|video)-/.test(name));
    await assert.rejects(() => prepareInventoryAudio(Buffer.from("invalid")));
    await assert.rejects(() => extractInventoryVideoFrames(Buffer.from("invalid")));
    const after = (await readdir(tmpdir())).filter(name => /^inventory-(audio|video)-/.test(name));
    assert.deepEqual(after.sort(), before.sort());
  });

  it("merges repeated video items without double counting", async () => {
    let index = 0;
    const items = await analyzeInventoryVideoFrames([Buffer.from("one"), Buffer.from("two")], async () => [
      { name: "Chair", room: "living", category: "chairs", quantity: ++index },
    ]);
    assert.equal(items.length, 1);
    assert.equal(items[0].quantity, 2);
  });

  it("fails instead of claiming success when any frame analysis fails", async () => {
    let count = 0;
    await assert.rejects(() => analyzeInventoryVideoFrames([Buffer.from("one"), Buffer.from("two")], async () => {
      if (++count === 2) throw new Error("provider unavailable");
      return [{ name: "Chair" }];
    }), /provider unavailable/);
    await assert.rejects(() => analyzeInventoryVideoFrames([Buffer.from("one")], async () => ({ malformed: true })));
  });
});
