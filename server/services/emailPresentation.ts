import { readFileSync } from "node:fs";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";

export const EMAIL_LOGO_PATH = "client/public/brand/v1/logos/official-color-email.png";
// PNG derivative of the official artwork; MIME converts data images to inline CID
// attachments. No remote tracking, invented domain or SVG-only client dependency.
export const EMAIL_LOGO = `data:image/png;base64,${readFileSync(EMAIL_LOGO_PATH).toString("base64")}`;
export const escapeEmail = (value: unknown) => String(value ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function emailFrame(content: string, language: "es" | "en" = "es") {
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#FBF9F6;color:#24152E;font-family:Montserrat,'Segoe UI',Arial,sans-serif;font-size:16px;line-height:1.6">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;width:100%"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border:1px solid #D9D0DF;border-radius:16px;table-layout:fixed">
<tr><td style="padding:24px;border-bottom:4px solid #FF6C00"><img src="${EMAIL_LOGO}" width="220" alt="U-Storage Go" style="display:block;width:220px;max-width:100%;height:auto"></td></tr>
<tr><td style="padding:24px;overflow-wrap:anywhere;word-break:break-word">${content}</td></tr>
<tr><td style="padding:24px;background:#F4EFF7;color:#4E2069;font-size:14px">${language === "es" ? "Atención" : "Support"}: 800 966 0000<br>${SUPPORT_MAILBOX}</td></tr>
</table></td></tr></table></body></html>`;
}
export function emailTextFrame(text: string, language: "es" | "en" = "es") {
  return emailFrame(`<div style="white-space:pre-wrap">${escapeEmail(text)}</div>`, language);
}
export function emailButton(url: string, label: string) {
  if (!/^https:\/\//i.test(url) || /[\s"'<>]/.test(url)) throw new Error("Revisa el enlace HTTPS de la comunicación.");
  return `<a href="${escapeEmail(url)}" style="display:inline-block;background:#FF6C00;color:#24152E;font-weight:600;padding:12px 24px;min-height:24px;border-radius:8px;text-decoration:none">${escapeEmail(label)}</a>`;
}
