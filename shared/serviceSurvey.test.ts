import test from "node:test";
import assert from "node:assert/strict";
import { INITIAL_SERVICE_SURVEY as initial, validateSurveyAnswers, surveyDefinition, canUseServiceSurvey, surveyCompletionLabel } from "./serviceSurvey";

const complete = () => ({ answers: Object.fromEntries(initial.questions.map(q => [q.id, { value: q.kind === "rating5" ? 5 : 10 }])), comments: "", respondentName: "" });
test("paper questionnaire preserves eight required distinct answers and recommendation 1–10", () => {
  assert.equal(initial.questions.length, 8);
  assert.equal(initial.questions.filter(q => q.overall).length, 1);
  assert.ok(initial.questions.every(q => q.required));
  assert.deepEqual(initial.questions.map(q => q.options.map(o => o.label)), [
    [], ["Contactarnos", "Cotizar la mudanza", "Las dos"], ["El precio de la mudanza", "La cobertura del seguro", "Las dos"], [],
    ["La atención recibida", "La puntualidad del equipo", "Las dos"], ["El trato del equipo", "El cuidado de sus pertenencias", "Las dos"],
    ["El pago", "La factura", "Las dos"], [],
  ]);
  assert.equal(validateSurveyAnswers(initial, complete()).overall, 5);
  const input = complete(); input.answers[initial.questions[0].id].value = 1;
  assert.equal(validateSurveyAnswers(initial, input).overall, 1, "no averaging or recommendation conversion");
  input.answers[initial.questions[7].id].value = 0;
  assert.throws(() => validateSurveyAnswers(initial, input));
});
test("digital required fields and low-score reasons obey frozen applicability, including payment N/A", () => {
  assert.throws(() => validateSurveyAnswers(initial, { answers: {} }));
  const input: any = complete(), q = initial.questions[6];
  input.answers[q.id] = { value: 2, reason: q.options[0].id };
  assert.equal(validateSurveyAnswers(initial, input).incomplete, false);
  for (const value of [3, 5, "not_applicable"]) {
    input.answers[q.id].value = value;
    assert.throws(() => validateSurveyAnswers(initial, input), "stale low reason must not be retained");
  }
  input.answers[q.id] = { value: "not_applicable" };
  assert.equal(validateSurveyAnswers(initial, input).incomplete, false);
  input.answers[initial.questions[1].id] = { value: "not_applicable" };
  assert.throws(() => validateSurveyAnswers(initial, input));
  input.answers[initial.questions[1].id] = { value: "missing" };
  assert.throws(() => validateSurveyAnswers(initial, input));
});
test("historical missing and illegible remain distinct; only an actual overall score rates a service", () => {
  const a = initial.questions[0].id, b = initial.questions[1].id;
  const result = validateSurveyAnswers(initial, { answers: { [a]: { value: 4 }, [b]: { value: "illegible" } } }, true);
  assert.equal(result.overall, 4); assert.equal(result.incomplete, true); assert.equal(result.answers[b].value, "illegible");
  assert.equal(validateSurveyAnswers(initial, { answers: { [a]: { value: "missing" } } }, true).overall, null);
  assert.equal(surveyCompletionLabel({ status: "unavailable", overall: null }), "Terminado · Calificación no disponible");
});
test("configuration requires action and module; service workspace visibility grants no survey command", () => {
  assert.equal(canUseServiceSurvey(["module:ratings"], "configure"), false);
  assert.equal(canUseServiceSurvey(["module:ratings", "action:ratings:manage"], "configure"), true);
  for (const action of ["send", "historical", "configure", "view"] as const)
    assert.equal(canUseServiceSurvey(["capability:services:read"], action), false);
  assert.equal(canUseServiceSurvey(["capability:services:cx_prepare"], "send"), true);
  assert.equal(canUseServiceSurvey(["capability:services:cx_prepare"], "historical"), false);
  assert.equal(canUseServiceSurvey(["capability:services:cx_close"], "historical"), true);
  assert.equal(surveyDefinition.safeParse({ ...initial, questions: initial.questions.map(q => ({ ...q, overall: false })) }).success, false);
});
