import sharp from "sharp";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { isInventoryParserResponse } from "../aiContracts";

export class MediaProcessingError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "MediaProcessingError"; }
}

/** No shell, no raw stderr or customer file names in errors. */
function runMediaCommand(command: string, args: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const process = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(output);
    };
    const timer = setTimeout(() => {
      process.kill("SIGKILL");
      finish(new MediaProcessingError("MEDIA_TIMEOUT", "Media processing timed out. Please use a shorter file."));
    }, timeoutMs);
    process.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.length > 1_000_000) {
        process.kill("SIGKILL");
        finish(new MediaProcessingError("INVALID_MEDIA", "Invalid media metadata."));
      }
    });
    process.on("error", () => finish(new MediaProcessingError("MEDIA_TOOL_UNAVAILABLE", "The media processing tool is unavailable.")));
    process.on("close", code => finish(code === 0 ? undefined : new MediaProcessingError("INVALID_MEDIA", "The file could not be decoded. Please check its format.")));
  });
}

export async function prepareInventoryImage(buffer: Buffer): Promise<Buffer> {
  try {
    return await sharp(buffer, { animated: false, limitInputPixels: 40_000_000 })
      .rotate().resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new MediaProcessingError("INVALID_IMAGE", "Image could not be decoded. For HEIC photos, export as JPEG or PNG.");
  }
}

export async function extractInventoryDocumentText(buffer: Buffer, extension: string): Promise<string> {
  if (extension === ".pdf") {
    // Keep the PDF worker/runtime out of ordinary app startup and non-PDF uploads.
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    try { return (await parser.getText({ pageJoiner: "" })).text; }
    finally { await parser.destroy(); }
  }
  if (extension === ".docx") {
    const zip = await JSZip.loadAsync(buffer);
    const document = zip.file("word/document.xml");
    if (!document) throw new MediaProcessingError("INVALID_DOCUMENT", "No Word document body was found.");
    // Check ZIP metadata before decompression; don't let a small archive expand
    // into unbounded XML. Standard DOCX does not need a DOCTYPE/entity declaration.
    const size = (document as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    if (typeof size !== "number" || size > 25 * 1024 * 1024) {
      throw new MediaProcessingError("DOCUMENT_TOO_LARGE", "The expanded Word document is too large.");
    }
    const xml = await document.async("string");
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new MediaProcessingError("INVALID_DOCUMENT", "Unsupported Word document declaration.");
    const parsed = new DOMParser().parseFromString(xml, "application/xml");
    const namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    return Array.from(parsed.getElementsByTagNameNS(namespace, "p"))
      .map(paragraph => Array.from(paragraph.getElementsByTagNameNS(namespace, "t"))
        .map(text => text.textContent || "").join(""))
      .filter(Boolean).join("\n");
  }
  if (extension === ".txt") return buffer.toString("utf8");
  throw new MediaProcessingError("UNSUPPORTED_DOCUMENT", "Unsupported document format.");
}

/** Convert voice containers/codecs to a supported MP3; never truncate speech. */
export async function prepareInventoryAudio(buffer: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "inventory-audio-"));
  try {
    const input = join(dir, "input");
    const output = join(dir, "voice.mp3");
    await writeFile(input, buffer);
    const metadata = JSON.parse(await runMediaCommand("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", input]));
    const duration = Number(metadata.format?.duration);
    const maxDuration = Number(process.env.QUOTE_BUDGET_AUDIO_SECONDS || 300);
    if (!Number.isFinite(maxDuration) || maxDuration <= 0 || !Number.isFinite(duration) || duration <= 0 || duration > maxDuration)
      throw new MediaProcessingError("AUDIO_TOO_LONG", "Use an audio recording of up to five minutes, or continue with manual inventory.");
    await runMediaCommand("ffmpeg", ["-nostdin", "-v", "error", "-i", input, "-vn", "-ac", "1", "-ar", "24000", "-b:a", "64k", output]);
    const audio = await readFile(output);
    if (!audio.length || audio.length > 25 * 1024 * 1024) {
      throw new MediaProcessingError("AUDIO_TOO_LARGE", "The converted audio exceeds the transcription limit. Please use a shorter file.");
    }
    return audio;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/** Sample up to 10 frames across the whole clip. This does not analyze its audio. */
export async function extractInventoryVideoFrames(buffer: Buffer, maxFrames = 10): Promise<Buffer[]> {
  const dir = await mkdtemp(join(tmpdir(), "inventory-video-"));
  try {
    const input = join(dir, "input");
    await writeFile(input, buffer);
    const metadata = JSON.parse(await runMediaCommand("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", input]));
    const duration = Number(metadata.format?.duration);
    const maxDuration = Number(process.env.QUOTE_BUDGET_VIDEO_SECONDS || 600);
    if (!Number.isFinite(maxDuration) || maxDuration <= 0 || duration > maxDuration)
      throw new MediaProcessingError("VIDEO_TOO_LONG", "Use a video of up to ten minutes, or continue with manual inventory.");
    if (!metadata.streams?.some((stream: { codec_type?: string }) => stream.codec_type === "video") ||
        !Number.isFinite(duration) || duration <= 0) {
      throw new MediaProcessingError("INVALID_VIDEO", "No playable video stream was found.");
    }
    const count = Math.min(maxFrames, Math.max(1, Math.ceil(duration / 3)));
    const frames: Buffer[] = [];
    for (let index = 0; index < count; index++) {
      const framePath = join(dir, `frame-${index}.jpg`);
      // Seek independently, avoiding a complete decode of a long video.
      // Stay inside the final frame's timestamp (low-frame-rate clips may have
      // no decodable frame in the last fraction of the container duration).
      const timestamp = duration * index / count;
      await runMediaCommand("ffmpeg", ["-nostdin", "-v", "error", "-ss", timestamp.toFixed(3), "-i", input, "-frames:v", "1", "-vf", "scale=1280:-2", "-pix_fmt", "yuvj420p", "-threads", "1", "-q:v", "3", framePath]);
      frames.push(await readFile(framePath));
    }
    return frames;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function analyzeInventoryVideoFrames(
  frames: Buffer[],
  analyze: (frame: Buffer) => Promise<unknown>,
): Promise<any[]> {
  const items = new Map<string, any>();
  for (const frame of frames) {
    // Fail explicitly on any unavailable/refused/malformed frame: partial success
    // could make a moving quote omit belongings.
    const result = await analyze(frame);
    if (!isInventoryParserResponse(result)) throw new MediaProcessingError("INVALID_AI_RESPONSE", "Video inventory analysis returned an invalid response.");
    for (const item of result as any[]) {
      const key = `${item.name}-${item.room}-${item.category}`.toLowerCase();
      const existing = items.get(key);
      if (existing) existing.quantity = Math.max(existing.quantity || 1, item.quantity || 1);
      else items.set(key, { ...item, quantity: item.quantity || 1 });
    }
  }
  return Array.from(items.values());
}
