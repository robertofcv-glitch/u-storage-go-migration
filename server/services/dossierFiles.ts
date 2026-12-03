import { z } from "zod";
import sharp from "sharp";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { validateDossierVideo, type DossierVideo } from "./dossierVideo";

export class DossierError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
export const dossierUploadInput = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().max(150),
  fileSize: z.number().int().positive().max(10 * 1024 * 1024),
  dataBase64: z.string().min(1).max(14 * 1024 * 1024),
  key: z.string().min(8).max(150),
  expectedReviewVersion: z.number().int().nonnegative().optional(),
  materialOrigin: z.string().trim().min(1).max(500).optional(),
}).strict();
export function safeDossierName(name: string) {
  return name.replace(/[\u0000-\u001f\u007f\\/"<>:|?*]/g, "_").slice(0, 200) || "archivo";
}
/** MIME is an assertion, not evidence. Validate bytes before persistence. */
export async function validateDossierFile(raw: unknown) {
  const binary = (raw as any)?.bytes;
  const { bytes: _bytes, ...metadata } = (raw && typeof raw === "object" ? raw : {}) as any;
  const body = dossierUploadInput.parse(Buffer.isBuffer(binary)
    ? { ...metadata, dataBase64: "YQ==" }
    : raw);
  const encoded = body.dataBase64;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
    throw new DossierError("Invalid base64 file", 400);
  const bytes = Buffer.isBuffer(binary) ? binary : Buffer.from(encoded, "base64");
  if (bytes.length !== body.fileSize || !bytes.length || bytes.length > 10 * 1024 * 1024)
    throw new DossierError("File size does not match", 400);
  const mime = body.mimeType.toLowerCase();
  let video: DossierVideo | undefined;
  if (["image/png", "image/jpeg", "image/webp"].includes(mime)) {
    try {
      const image = sharp(bytes, { limitInputPixels: 40_000_000, animated: false });
      const info = await image.metadata();
      if (`image/${info.format === "jpeg" ? "jpeg" : info.format}` !== mime || (info.pages || 1) > 1)
        throw new Error("Image mismatch");
      await image.resize({ width: 64, height: 64, fit: "inside" }).png().toBuffer();
    } catch { throw new DossierError("Invalid or oversized image", 415); }
  } else if (["video/mp4", "video/webm"].includes(mime)) {
    try { video = await validateDossierVideo(bytes, mime); }
    catch { throw new DossierError("Invalid or unsupported video. Use MP4 (H.264/AAC) or WebM (VP8/VP9, Opus/Vorbis), up to 5 minutes, 1080p and 60 fps. Retry if validation is busy.", 415); }
  } else if (mime === "application/pdf") {
    if (!bytes.subarray(0, 8).toString("ascii").startsWith("%PDF-") || !bytes.subarray(-2048).includes(Buffer.from("%%EOF")))
      throw new DossierError("Invalid PDF file", 415);
    // Lazy loading keeps the PDF worker out of non-document routes and startup.
    try {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: bytes });
      try {
        const info = await parser.getInfo();
        if (!info.total || info.total > 1000) throw new Error("Invalid page count");
      } finally { await parser.destroy(); }
    } catch { throw new DossierError("Invalid or unsupported PDF file", 415); }
  } else if (["text/plain", "text/csv"].includes(mime)) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error("Binary text");
    } catch { throw new DossierError("Text files must contain valid UTF-8 text", 415); }
  } else if (["application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(mime)) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const files = Object.values(zip.files);
      const total = files.reduce((n, f: any) => n + (f._data?.uncompressedSize || 0), 0);
      const root = mime.includes("wordprocessing") ? "word/document.xml" : "xl/workbook.xml";
      if (files.length > 2000 || total > 30 * 1024 * 1024 || !zip.file("[Content_Types].xml") || !zip.file(root) ||
        files.some((f: any) => /vbaProject|(^|\/)\.\.(\/|$)/i.test(f.name) ||
          (!f.dir && !Number.isFinite(f._data?.uncompressedSize)))) throw new Error("Invalid office document");
      for (const [entry, expectedRoot] of [["[Content_Types].xml", "Types"], [root, mime.includes("wordprocessing") ? "document" : "workbook"]]) {
        const xml = await zip.file(entry)!.async("string");
        if (/<!DOCTYPE|<!ENTITY|macroEnabled/i.test(xml)) throw new Error("Unsafe XML");
        let invalid = false;
        const document = new DOMParser({ onError(level) { if (level !== "warning") invalid = true; } }).parseFromString(xml, "application/xml");
        if (invalid || document.documentElement?.localName !== expectedRoot || !document.documentElement?.namespaceURI)
          throw new Error("Invalid Office XML");
      }
    } catch { throw new DossierError("Invalid or unsafe Office document", 415); }
  } else {
    throw new DossierError("Unsupported format. Use JPEG, PNG, WebP, MP4, WebM, PDF, DOCX, XLSX, TXT or CSV.", 415);
  }
  return { ...body, mimeType: mime, fileName: safeDossierName(body.fileName), bytes, video };
}
