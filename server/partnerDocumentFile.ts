import type { Response } from "express";
import { DocumentError, safeDocumentName } from "./services/partnerDocuments";
/** Shared protected-file response; callers must authorize the document first. */
export function sendPartnerDocumentFile(res: Response, document: any, download = false) {
  if (!document.fileData) throw new DocumentError(404, "Document file not found");
  const bytes = Buffer.from(document.fileData, "base64");
  const known = ["application/pdf", "image/jpeg", "image/png"].includes(document.fileType || "");
  const name = safeDocumentName(document.fileName);
  res.set({ "Content-Type": known ? document.fileType : "application/octet-stream", "Content-Length": String(bytes.length),
    "Content-Disposition": `${download || !known ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'self'",
    "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  res.send(bytes);
}
