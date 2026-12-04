import { spawn } from "node:child_process";
import { open, stat } from "node:fs/promises";
import { DOSSIER_VIDEO_POLICY as P } from "@shared/dossierVideoPolicy";

/** Local-only commands, fixed codecs, one thread, bounded address space/CPU/files.
 * Reject on any decode error; never trim, drop audio or substitute an original. */
function run(tool: "ffmpeg" | "ffprobe", args: string[], signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn("prlimit", ["--as=1073741824", "--cpu=180", `--fsize=${P.outputBytes}`,
      "--nofile=64", "--", tool, ...args], { stdio: ["ignore", "pipe", "ignore"] });
    let output = "", failure: Error | undefined;
    const abort = () => { failure = new Error("Video processing cancelled or timed out"); child.kill("SIGKILL"); };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    child.stdout.on("data", chunk => {
      output += chunk.toString();
      if (output.length > 64_000) { failure = new Error("Excessive media metadata"); child.kill("SIGKILL"); }
    });
    child.once("error", () => { failure = new Error("Video tools unavailable"); });
    child.once("close", code => {
      signal.removeEventListener("abort", abort);
      if (failure || code !== 0) reject(failure || new Error("Invalid video or processing resource limit reached"));
      else resolve(output);
    });
  });
}
async function signature(file: string, mime: string, signal: AbortSignal) {
  const handle = await open(file, "r");
  try {
    const size = (await handle.stat()).size, head = Buffer.alloc(4096);
    await handle.read(head, 0, Math.min(size, head.length), 0);
    if (mime === "video/webm") {
      // Header must explicitly declare WebM (not generic Matroska).
      if (head.readUInt32BE(0) !== 0x1a45dfa3 || !head.subarray(0, 256).includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d])))
        throw new Error("Use a WebM container, not MOV/MKV");
    } else {
      let at = 0, moov = false, mdat = false, boxes = 0;
      while (at < size) {
        if (signal.aborted) throw new Error("Video inspection cancelled or timed out");
        if (++boxes > 65_536) throw new Error("Excessive MP4 container fragmentation; export a simpler MP4 copy");
        const box = Buffer.alloc(16);
        if ((await handle.read(box, 0, Math.min(16, size - at), at)).bytesRead < 8) throw new Error("Truncated MP4");
        let length = box.readUInt32BE(0), header = 8;
        const type = box.toString("ascii", 4, 8);
        if (length === 1) {
          const wide = box.readBigUInt64BE(8);
          if (wide > BigInt(size)) throw new Error("Invalid MP4 box");
          length = Number(wide); header = 16;
        } else if (!length) length = size - at;
        if (length < header || at + length > size) throw new Error("Invalid MP4 box");
        if (at === 0 && (type !== "ftyp" || !/isom|iso[2-6]|mp4[12]|avc1|M4V /.test(head.toString("ascii", header, Math.min(length, 256)))))
          throw new Error("Unsupported MP4 container; export H.264/AAC MP4");
        if (type === "moov") moov = true;
        if (type === "mdat" && length > header) mdat = true;
        at += length;
      }
      if (!moov || !mdat) throw new Error("Incomplete MP4");
    }
  } finally { await handle.close(); }
}
export async function probeOptimizationVideo(file: string, mime: string, signal: AbortSignal) {
  if (signal.aborted) throw new Error("Video inspection cancelled or timed out");
  await signature(file, mime, signal);
  const data = JSON.parse(await run("ffprobe", ["-v", "error", "-threads", "1", "-max_alloc", "67108864",
    "-protocol_whitelist", "file", "-format_whitelist", mime === "video/mp4" ? "mov" : "matroska,webm",
    "-show_entries", "format=duration:stream=codec_name,codec_type,width,height,avg_frame_rate,pix_fmt,sample_aspect_ratio:stream_side_data=rotation",
    "-of", "json", file], signal));
  const streams: any[] = data.streams || [], video = streams.find(s => s.codec_type === "video");
  const duration = Number(data.format?.duration);
  const [n, d] = String(video?.avg_frame_rate).split("/").map(Number);
  if (!video || streams.length > 2 || streams.filter(s => s.codec_type === "video").length !== 1 ||
    streams.some(s => !["video", "audio"].includes(s.codec_type)) ||
    !(duration > 0 && duration <= P.durationSeconds) ||
    !(video.width > 0 && video.height > 0 && video.width <= 1920 && video.height <= 1920 &&
      video.width * video.height <= 1920 * 1080 && n / d > 0 && n / d <= 60) ||
    !["yuv420p", "yuvj420p"].includes(video.pix_fmt) ||
    !["1:1", "0:1", undefined].includes(video.sample_aspect_ratio))
    throw new Error("Use video up to 5 minutes, 1080p, 60 fps with square pixels");
  for (const s of streams) {
    const codecs = s.codec_type === "video" ? (mime === "video/mp4" ? ["h264"] : ["vp8", "vp9"])
      : (mime === "video/mp4" ? ["aac"] : ["opus", "vorbis"]);
    if (!codecs.includes(s.codec_name)) throw new Error("Unsupported codec. Export MP4 H.264/AAC or WebM VP8/VP9 Opus/Vorbis; MOV/HEVC is not supported");
  }
  return { duration, video, audio: streams.some(s => s.codec_type === "audio"), codecs: streams.map(s => s.codec_name as string) };
}
export async function optimizeDossierVideo(input: string, output: string, mime: string, sourceSize: number, signal: AbortSignal) {
  const before = await probeOptimizationVideo(input, mime, signal);
  await run("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-err_detect", "explode", "-max_alloc", "67108864",
    "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file",
    "-format_whitelist", mime === "video/mp4" ? "mov" : "matroska,webm", "-i", input,
    "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "-1",
    "-vf", "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=fps='min(source_fps,30)'",
    "-c:v", "libx264", "-preset", "fast", "-crf", "25", "-pix_fmt", "yuv420p", "-threads", "1",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", "-f", "mp4", output], signal);
  const size = (await stat(output)).size;
  if (!size || size > P.outputBytes || size >= sourceSize) throw new Error("Optimization could not produce a smaller copy within 50 MiB. Export a smaller supported video and retry");
  const after = await probeOptimizationVideo(output, "video/mp4", signal);
  const decoded = await run("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-err_detect", "explode",
    "-threads", "1", "-protocol_whitelist", "file", "-f", "mov", "-i", output,
    "-map", "0:v:0", "-map", "0:a?", "-threads", "1", "-progress", "pipe:1", "-f", "null", "-"], signal);
  const times = [...decoded.matchAll(/^out_time_us=(\d+)$/gm)].map(m => Number(m[1]) / 1e6);
  const rotation = Number(before.video.side_data_list?.find((s: any) => s.rotation != null)?.rotation || 0);
  const turns = Math.abs(rotation % 180) === 90;
  const sourceRatio = turns ? before.video.height / before.video.width : before.video.width / before.video.height;
  const resultRatio = after.video.width / after.video.height;
  if (Math.abs(after.duration - before.duration) > .25 || before.audio !== after.audio ||
    after.video.width > 1280 || after.video.height > 720 ||
    Math.abs(sourceRatio - resultRatio) > 2 / after.video.height + .001 ||
    !times.length || Math.max(...times) < before.duration - .25)
    throw new Error("Video timeline or audio did not survive optimization");
  return { contract: "dossier-video-v1" as const, codecs: after.codecs };
}
