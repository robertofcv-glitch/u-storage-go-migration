import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { syntheticTemplateValues } from "./catalogEmail";
import { EDITORIAL_PREFIX } from "./communicationEditorial";
import { EMAIL_LOGO } from "./emailPresentation";

// These exact inert head tags and exact official PNG are emitted by emailFrame.
// Do not allow arbitrary meta directives or data URLs supplied by template authors.
const frameMeta = ['<meta charset="utf-8">', '<meta name="viewport" content="width=device-width,initial-scale=1">'];

const contentSchema = z.object({
  subjectEs: z.string().trim().min(1, "Falta el asunto en español.").max(998),
  subjectEn: z.string().max(998).default(""),
  bodyHtmlEs: z.string().trim().min(1, "Falta el cuerpo en español.").max(200_000),
  bodyHtmlEn: z.string().max(200_000).default(""),
  bodyTextEs: z.string().max(100_000).nullable().optional(),
  bodyTextEn: z.string().max(100_000).nullable().optional(),
});
export function validateCatalogContent(value: unknown, before?: any) {
  const content = contentSchema.parse(value);
  for (const field of ["subjectEs", "subjectEn", "bodyHtmlEs", "bodyHtmlEn", "bodyTextEs", "bodyTextEn"] as const) {
    const source = content[field] || "";
    // Existing custom variables are retained, but cannot be invented in new revisions.
    const allowed = new Set(Object.keys(syntheticTemplateValues));
    for (const match of String(before?.[field] || "").matchAll(/\{\{(\w+)\}\}/g)) allowed.add(match[1]);
    for (const match of source.matchAll(/\{\{(\w+)\}\}/g)) {
      if (!allowed.has(match[1])) throw new Error(`Variable no admitida: ${match[1]}.`);
    }
    if (/\{\{|\}\}/.test(source.replace(/\{\{\w+\}\}/g, ""))) throw new Error("Variable incompleta o inválida.");
    if (field.startsWith("subject") && /[\r\n]/.test(source)) throw new Error("El asunto no admite saltos de línea.");
    if (field.startsWith("bodyHtml") && source) {
      const inspected = frameMeta.reduce((html, tag) => html.split(tag).join(""),
        source.split(EMAIL_LOGO).join("https://official-asset.example.test/logo.png"));
      const safe = sanitizeHtml(source, {
        allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img", "h1", "h2", "table", "tbody", "tr", "td"]),
        allowedAttributes: { "*": ["style", "class", "width", "height", "align", "role", "cellpadding", "cellspacing"],
          a: ["href", "title"], img: ["src", "alt", "width", "height"] },
        allowedSchemes: ["https", "mailto", "tel"], allowProtocolRelative: false,
        transformTags: {
          "*": (tagName, attribs) => {
            if (tagName === "meta") {
              const entries = Object.keys(attribs);
              if (!(entries.length === 1 && attribs.charset === "utf-8") &&
                !(entries.length === 2 && attribs.name === "viewport" && attribs.content === "width=device-width,initial-scale=1"))
                throw new Error("Directiva HTML no segura.");
            }
            for (const [name, attribute] of Object.entries(attribs)) {
              if (/^on/i.test(name) || name === "srcdoc") throw new Error("Atributo HTML no seguro.");
              if (["href", "src", "action", "background", "xlink:href"].includes(name) &&
                !(tagName === "img" && name === "src" && attribute === EMAIL_LOGO) &&
                !/^(https:\/\/|mailto:|tel:|\{\{\w+\}\}$)/i.test(attribute))
                throw new Error("Usa enlaces HTTPS o variables de enlace admitidas.");
              if (name === "style" && /url|expression|import|[\\<>]/i.test(attribute))
                throw new Error("Estilo HTML no seguro.");
            }
            return { tagName, attribs };
          },
        },
      });
      if (/<\s*(script|style|iframe|object|embed|form|input|svg|math|link|meta|base)\b|\bon\w+\s*=|javascript\s*:|data\s*:|expression\s*\(|url\s*\(/i.test(inspected))
        throw new Error("El contenido contiene HTML o enlaces no seguros.");
      if (!sanitizeHtml(source, { allowedTags: [], allowedAttributes: {} }).trim())
        throw new Error("El cuerpo debe incluir texto legible.");
      // Parse links as well as checking raw markup; entity-encoded protocols are unsafe too.
      const links = [...inspected.matchAll(/(?:href|src)\s*=\s*["']([^"']*)["']/gi)];
      if (links.some(([, url]) => !/^(https:\/\/|mailto:|tel:|\{\{\w+\}\})/i.test(url)) || (!safe && source))
        throw new Error("Usa enlaces HTTPS o variables de enlace admitidas.");
      const decoded = inspected.replace(/&#(x[0-9a-f]+|\d+);?/gi, (_, code) => String.fromCharCode(
        code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : parseInt(code, 10)));
      if (/javascript\s*:|data\s*:|\bon\w+\s*=/i.test(decoded)) throw new Error("Enlace no seguro.");
    }
    if (before && source !== (before[field] || "")) {
      const required = [...String(before[field] || "").matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]);
      if (required.some(key => !source.includes(`{{${key}}}`))) throw new Error("Conserva las variables requeridas de esta plantilla.");
    }
  }
  return content;
}
export function catalogWrite(value: any, before?: any) {
  if (before?.templateKey?.startsWith(EDITORIAL_PREFIX) || value.templateKey?.startsWith(EDITORIAL_PREFIX))
    throw new Error("Usa el editor de contenido del sistema.");
  if (before && value.templateKey !== undefined && value.templateKey !== before.templateKey)
    throw new Error("La clave estable no se puede cambiar.");
  const content = validateCatalogContent({ ...before, ...value }, before);
  if (before) return { ...content, ...(typeof value.nameEs === "string" ? { nameEs: value.nameEs.slice(0, 200) } : {}),
    ...(typeof value.nameEn === "string" ? { nameEn: value.nameEn.slice(0, 200) } : {}) };
  const key = z.string().regex(/^[a-z][a-z0-9_.-]{2,99}$/).parse(value.templateKey);
  return { ...content, templateKey: key, nameEs: z.string().trim().min(1).max(200).parse(value.nameEs),
    nameEn: typeof value.nameEn === "string" ? value.nameEn.slice(0, 200) : "", category: "transactional",
    channel: "email", sendMode: "manual", isActive: false, triggerId: null, senderId: null };
}
