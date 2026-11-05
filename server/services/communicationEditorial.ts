import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { emailTemplates } from "@shared/schema";

export const EDITORIAL_PREFIX = "system_editorial.";
export const editorialKeys = ["quote.pre_quote_received", "reviewed_final_quote", "paid_service_confirmation"] as const;
export type EditorialKey = typeof editorialKeys[number];
const plain = z.string().trim().max(1200).refine(value => !/[<>{}]|https?:|www\.|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/i.test(value),
  "Usa texto editorial sin HTML, variables ni enlaces.");
export const editorialSchema = z.object({
  introEs: plain.refine(value => !!value, "Falta la introducción en español."),
  closingEs: plain.refine(value => !!value, "Falta el cierre en español."),
  introEn: plain.default(""), closingEn: plain.default(""),
}).strict();
export type Editorial = z.infer<typeof editorialSchema>;
export const defaultEditorial: Editorial = {
  introEs: "Gracias por confiar en U-Storage Go.", closingEs: "Si tienes dudas, responde a este correo.",
  introEn: "Thank you for choosing U-Storage Go.", closingEn: "If you have questions, reply to this email.",
};
export function editorialFromRecord(record: any): Editorial {
  return editorialSchema.parse({ introEs: record.subjectEs, closingEs: record.bodyTextEs,
    introEn: record.subjectEn || "", closingEn: record.bodyTextEn || "" });
}
/** Read at composition time only. Never consult mutable content during dispatch. */
export async function loadEditorial(key: EditorialKey, database: Pick<typeof db, "select"> = db): Promise<Editorial> {
  const [row] = await database.select().from(emailTemplates).where(eq(emailTemplates.templateKey, EDITORIAL_PREFIX + key));
  return row ? editorialFromRecord(row) : { ...defaultEditorial };
}
export async function allEditorial() {
  const rows = await db.select().from(emailTemplates)
    .where(inArray(emailTemplates.templateKey, editorialKeys.map(key => EDITORIAL_PREFIX + key)));
  return Object.fromEntries(editorialKeys.map(key => {
    const row = rows.find(row => row.templateKey === EDITORIAL_PREFIX + key);
    return [key, row ? editorialFromRecord(row) : { ...defaultEditorial }];
  })) as Record<EditorialKey, Editorial>;
}
export async function saveEditorial(key: EditorialKey, value: unknown) {
  const content = editorialSchema.parse(value);
  await db.insert(emailTemplates).values({
    templateKey: EDITORIAL_PREFIX + key, category: "system_editorial", channel: "email", sendMode: "manual", isActive: false,
    subjectEs: content.introEs, subjectEn: content.introEn, bodyTextEs: content.closingEs, bodyTextEn: content.closingEn,
    bodyHtmlEs: "", bodyHtmlEn: "",
  }).onConflictDoUpdate({ target: emailTemplates.templateKey, set: {
    subjectEs: content.introEs, subjectEn: content.introEn, bodyTextEs: content.closingEs,
    bodyTextEn: content.closingEn, updatedAt: new Date(),
  } });
  return content;
}
export function editorialText(content: Editorial | undefined, language: "es" | "en", section: "intro" | "closing") {
  if (!content) return "";
  return content[`${section}${language === "es" ? "Es" : "En"}`];
}
