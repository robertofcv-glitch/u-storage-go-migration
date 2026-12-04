import { z } from "zod";
import { hasPlatformManagement, hasPlatformPermission, PLATFORM_CAPABILITIES as C } from "./platformAdmin";

export const surveyTrigger = z.enum(["in_progress", "service_performed", "disabled"]);
export const surveyOption = z.object({ id: z.string().uuid(), label: z.string().trim().min(1).max(300), active: z.boolean() }).strict();
export const surveyQuestion = z.object({
  id: z.string().uuid(), revision: z.number().int().positive(), text: z.string().trim().min(1).max(800),
  kind: z.enum(["rating5", "recommend10"]), overall: z.boolean(), required: z.boolean(), active: z.boolean(),
  options: z.array(surveyOption).max(20), notApplicable: z.boolean(),
}).strict();
export const surveyDefinition = z.object({
  title: z.string().trim().min(1).max(160), intro: z.string().trim().min(1).max(2000),
  closing: z.string().trim().min(1).max(1000), questions: z.array(surveyQuestion).min(1).max(40),
}).strict().superRefine((v, ctx) => {
  if (new Set(v.questions.map(q => q.id)).size !== v.questions.length) ctx.addIssue({ code: "custom", message: "Identidades repetidas" });
  const overall = v.questions.filter(q => q.active && q.overall);
  if (overall.length !== 1 || overall[0].kind !== "rating5" || !overall[0].required || overall[0].notApplicable)
    ctx.addIssue({ code: "custom", message: "Conserva una pregunta general obligatoria de 1 a 5, sin No aplica." });
  for (const q of v.questions) {
    if (new Set(q.options.map(o => o.id)).size !== q.options.length ||
        q.kind === "recommend10" && (q.notApplicable || q.options.some(o => o.active)))
      ctx.addIssue({ code: "custom", message: "Opciones o escala inválidas" });
  }
});
export type SurveyDefinition = z.infer<typeof surveyDefinition>;
export type SurveyQuestion = z.infer<typeof surveyQuestion>;
const qid = (n: number) => `82500000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const choices = [
  [], ["Contactarnos", "Cotizar la mudanza", "Las dos"],
  ["El precio de la mudanza", "La cobertura del seguro", "Las dos"], [],
  ["La atención recibida", "La puntualidad del equipo", "Las dos"],
  ["El trato del equipo", "El cuidado de sus pertenencias", "Las dos"],
  ["El pago", "La factura", "Las dos"], [],
];
export const INITIAL_SERVICE_SURVEY: SurveyDefinition = {
  title: "Encuesta de servicio",
  intro: "Gracias por confiar en nosotros. ¿Cuál fue su experiencia con su mudanza? Nos encantaría saberlo, solo le tomará un minuto.",
  closing: "¡Gracias por su tiempo!",
  questions: [
    "¿Cómo califica nuestro servicio de mudanza?",
    "¿Qué tan fácil fue contactarnos para cotizar su mudanza?",
    "¿Le quedaron claros el precio de la mudanza y la cobertura del seguro?",
    "¿La información y los mensajes que recibió por nuestros medios digitales fueron claros y útiles?",
    "¿Se sintió bien atendido y el equipo llegó a la hora acordada?",
    "¿El equipo le atendió bien y cuidó sus pertenencias?",
    "¿Fue fácil hacer el pago y obtener su factura?",
    "Del 1 al 10, ¿qué tan probable es que nos recomiende con un familiar o amigo?",
  ].map((text, i) => ({ id: qid(i + 1), revision: 1, text, kind: i === 7 ? "recommend10" : "rating5",
    overall: i === 0, required: true, active: true, notApplicable: i === 6,
    options: choices[i].map((label, j) => ({ id: qid(100 + i * 10 + j), label, active: true })) })),
};
export const SURVEY_SCALE5 = ["Muy mal", "Mal", "Regular", "Bien", "Excelente"];
export const surveyAnswer = z.object({
  value: z.union([z.number().int().min(1).max(10), z.literal("not_applicable"), z.literal("missing"), z.literal("illegible")]),
  reason: z.string().uuid().optional(),
}).strict();
export const surveySubmission = z.object({
  answers: z.record(z.string().uuid(), surveyAnswer),
  comments: z.string().trim().max(4000).default(""), respondentName: z.string().trim().max(160).default(""),
}).strict();
export type SurveySubmission = z.infer<typeof surveySubmission>;
export function validateSurveyAnswers(definition: SurveyDefinition, raw: unknown, historical = false) {
  const result = surveySubmission.parse(raw);
  const questions = definition.questions.filter(q => q.active);
  if (Object.keys(result.answers).some(id => !questions.some(q => q.id === id))) throw new Error("Pregunta desconocida");
  for (const q of questions) {
    const answer = result.answers[q.id];
    if (!answer) {
      if (q.required && !historical) throw new Error(`Responde: ${q.text}`);
      continue;
    }
    const value = answer.value;
    if (value === "missing" || value === "illegible") {
      if (!historical || answer.reason) throw new Error("Respuesta incompleta");
      continue;
    }
    if (value === "not_applicable" ? !q.notApplicable : value > (q.kind === "rating5" ? 5 : 10))
      throw new Error("Respuesta fuera de escala");
    if (answer.reason && !(typeof value === "number" && value <= 2 && q.kind === "rating5" &&
        q.options.some(o => o.active && o.id === answer.reason))) throw new Error("Motivo no aplicable");
  }
  const overall = result.answers[questions.find(q => q.overall)!.id]?.value;
  const incomplete = questions.some(q => !result.answers[q.id] || ["missing", "illegible"].includes(String(result.answers[q.id].value)));
  return { ...result, overall: typeof overall === "number" ? overall : null, incomplete };
}
export const surveyStageEligible = (stage: string) => ["in_progress", "service_performed", "closed", "finished", "completed", "post_service"].includes(stage);
export function canUseServiceSurvey(p: readonly string[], action: "view" | "send" | "configure" | "historical") {
  if (p.includes("*")) return true;
  if (action === "configure") return hasPlatformManagement(p, "action:ratings:manage");
  if (action === "historical") return hasPlatformPermission(p, C.SERVICE_CX_CLOSE);
  if (action === "send") return hasPlatformPermission(p, C.SERVICE_CX_PREPARE) || hasPlatformPermission(p, C.SERVICE_CX_CLOSE);
  return p.includes("module:ratings") || [C.SERVICE_CX_PREPARE, C.SERVICE_CX_CLOSE].some(k => p.includes(k));
}
export type SurveyProjection = { status: "rated" | "unrated" | "unavailable"; overall: number | null };
export function surveyCompletionLabel(projection?: SurveyProjection | null) {
  return projection?.status === "rated" ? "Terminado · Calificado" :
    projection?.status === "unrated" ? "Terminado · Sin calificar" : "Terminado · Calificación no disponible";
}
