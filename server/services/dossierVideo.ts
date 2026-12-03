import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type DossierVideo = { contract: "dossier-video-v1"; codecs: string[] };
let active = 0;

/** Fixed commands/paths only. No network protocols, shell, stderr logging or
 * user-selected demuxers. Full decode is bounded independently of file size. */
function run(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    let output = "", settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) { child.kill("SIGKILL"); reject(error); } else resolve(output);
    };
    const timer = setTimeout(() => finish(new Error("Video validation timed out")), 20_000);
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.length > 64_000) finish(new Error("Excessive media metadata"));
    });
    child.on("error", () => finish(new Error("Video validation unavailable")));
    child.on("close", code => finish(code === 0 ? undefined : new Error("Invalid video")));
  });
}

function mp4Structure(bytes: Buffer) {
  let offset = 0, media = false, metadata = false, format = false;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error("Truncated MP4 box");
    let size = bytes.readUInt32BE(offset), header = 8;
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (size === 1) {
      if (offset + 16 > bytes.length) throw new Error("Truncated MP4 size");
      const large = bytes.readBigUInt64BE(offset + 8);
      if (large > BigInt(bytes.length)) throw new Error("Oversized MP4 box");
      size = Number(large); header = 16;
    } else if (!size) size = bytes.length - offset;
    if (size < header || offset + size > bytes.length) throw new Error("Invalid MP4 size");
    if (type === "ftyp") {
      if (offset !== 0 || size < header + 8) throw new Error("Invalid MP4 format");
      const brands = bytes.toString("ascii", offset + header, offset + size);
      if (!/isom|iso[2-6]|mp4[12]|avc1|M4V /.test(brands)) throw new Error("Unsupported MP4 brand");
      format = true;
    }
    if (type === "moov") metadata = true;
    if (type === "mdat" && size > header) media = true;
    offset += size;
  }
  if (!format || !metadata || !media) throw new Error("Incomplete MP4");
}

function webmStructure(bytes: Buffer) {
  if (bytes.readUInt32BE(0) !== 0x1a45dfa3) throw new Error("Invalid EBML");
  function vint(at: number, id = false) {
    let length = 1;
    while (length <= 8 && !(bytes[at] & (0x80 >> (length - 1)))) length++;
    if (length > (id ? 4 : 8) || at + length > bytes.length) throw new Error("Invalid EBML size");
    let value = id ? bytes[at] : bytes[at] & (0xff >> length);
    for (let i = 1; i < length; i++) value = value * 256 + bytes[at + i];
    if (!Number.isSafeInteger(value)) throw new Error("Invalid EBML value");
    return { length, value };
  }
  const header = vint(4), end = 4 + header.length + header.value;
  if (end > Math.min(bytes.length, 4096)) throw new Error("Invalid EBML header");
  let at = 4 + header.length, webm = false;
  while (at < end) {
    const id = vint(at, true); at += id.length;
    const size = vint(at); at += size.length;
    if (at + size.value > end) throw new Error("Invalid EBML element");
    if (id.value === 0x4282) webm = bytes.toString("ascii", at, at + size.value) === "webm";
    at += size.value;
  }
  if (!webm || at !== end) throw new Error("Not WebM");
}

export async function validateDossierVideo(bytes: Buffer, mime: string): Promise<DossierVideo> {
  if (active >= 2) throw new Error("Video validation capacity reached; retry this file");
  active++;
  let directory: string | undefined;
  try {
    if (bytes.length < 16 || bytes.length > 10 * 1024 * 1024) throw new Error("Invalid video size");
    if (mime === "video/mp4") mp4Structure(bytes); else webmStructure(bytes);
    directory = await mkdtemp(join(tmpdir(), "dossier-video-"));
    const input = join(directory, "input");
    await writeFile(input, bytes, { mode: 0o600 });
    const format = mime === "video/mp4" ? "mov" : "matroska";
    const metadata = JSON.parse(await run("ffprobe", ["-v", "error", "-threads", "1", "-protocol_whitelist", "file",
      "-f", format, "-show_entries", "format=duration:stream=codec_name,codec_type,width,height,avg_frame_rate,pix_fmt", "-of", "json", input]));
    const duration = Number(metadata.format?.duration);
    const streams = metadata.streams;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 300 || !Array.isArray(streams) ||
      streams.length < 1 || streams.length > 2 || streams.filter(s => s.codec_type === "video").length !== 1 ||
      streams.some(s => !["video", "audio"].includes(s.codec_type))) throw new Error("Unsupported video streams");
    for (const stream of streams) {
      if (stream.codec_type === "video") {
        const [n, d] = String(stream.avg_frame_rate).split("/").map(Number), fps = n / d;
        if (!(stream.width > 0 && stream.height > 0 && stream.width <= 1920 && stream.height <= 1920 &&
          stream.width * stream.height <= 1920 * 1080 && fps > 0 && fps <= 60) ||
          !(mime === "video/mp4" ? ["h264"] : ["vp8", "vp9"]).includes(stream.codec_name) ||
          !["yuv420p", "yuvj420p"].includes(stream.pix_fmt)) throw new Error("Unsupported video codec or dimensions");
      } else if (!(mime === "video/mp4" ? ["aac"] : ["opus", "vorbis"]).includes(stream.codec_name))
        throw new Error("Unsupported audio codec");
    }
    const decoded = await run("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-err_detect", "explode",
      "-threads", "1", "-protocol_whitelist", "file", "-f", format, "-i", input,
      "-map", "0:v:0", "-map", "0:a?", "-threads", "1", "-progress", "pipe:1", "-f", "null", "-"]);
    const times = [...decoded.matchAll(/^out_time_us=(\d+)$/gm)].map(m => Number(m[1]) / 1_000_000);
    if (!times.length || Math.max(...times) < duration - 0.25)
      throw new Error("Truncated video timeline");
    return { contract: "dossier-video-v1", codecs: streams.map(s => s.codec_name) };
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
    active--;
  }
}
