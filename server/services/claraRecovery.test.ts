import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAiClient, DEFAULT_AI_MODEL, type AiCreateRequest } from "../aiProvider";
import { isClaraResponse } from "../aiContracts";
import { createClaraReply, type ClaraReply, type ClaraInventoryItem } from "./claraRecovery";
import { replyQualityWarnings } from "../../scripts/clara-reply-quality.mjs";

const chair: ClaraInventoryItem = { name: "Sillas de Comedor", room: "comedor", category: "chairs", quantity: 2 };
const table: ClaraInventoryItem = { name: "Mesa de Comedor", room: "comedor", category: "tables", quantity: 1 };
const apply = (inventory: ClaraInventoryItem[], reply: ClaraReply) => {
  const names = Array.isArray(reply.removeItems) ? reply.removeItems.map(item => item.name.toLowerCase()) : [];
  return [
    ...(reply.removeItems === "all" ? [] : inventory.filter(item => !names.includes(item.name.toLowerCase()))),
    ...(reply.newItems || []),
  ];
};

async function run(message: string, replies: Array<ClaraReply | Error>, isSpanish = true) {
  let calls = 0;
  const client = createAiClient({
    env: {}, logger: () => {},
    anthropicTransport: async ({ body }) => {
      assert.equal(body.model, DEFAULT_AI_MODEL);
      assert.equal(body.temperature, undefined);
      const reply = replies[calls++];
      assert.ok(reply, "Recovery must be bounded to the supplied responses");
      if (reply instanceof Error) throw reply;
      return { model: DEFAULT_AI_MODEL, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }] };
    },
  });
  const request: AiCreateRequest = {
    model: DEFAULT_AI_MODEL, max_tokens: 2048,
    messages: [{ role: "system", content: "Synthetic fixture" }, { role: "user", content: message }],
    response_format: { type: "json_object" }, validateJson: isClaraResponse,
  };
  const result = await createClaraReply({
    request, create: client.chat.completions.create, message, isSpanish,
    itemNames: ["Mesa de Comedor", "Sillas de Comedor", "Piano"],
    normalizeItems: items => items,
  });
  return { result, calls };
}

// Recorded synthetic conversations reproduce the original four false positives.
// Strip only the server-appended warning to reconstruct valid provider output.
const recorded = JSON.parse(readFileSync("reports/clara-agent-tests/baseline-results.json", "utf8")).results;
for (const scenario of recorded.filter((item: any) => item.message)) {
  test(`recorded conversation: ${scenario.title} uses one provider call`, async () => {
    const reply = {
      message: scenario.response.split("\n\n⚠️")[0],
      newItems: scenario.additions, removeItems: scenario.removals,
    };
    const { result, calls } = await run(scenario.message, [reply]);
    assert.equal(calls, 1);
    assert.deepEqual(apply(scenario.before, result), scenario.after.map(({ id, ...item }: any) => item).map((item: any) => {
      const existing = scenario.before.find((before: any) => before.name === item.name && before.quantity === item.quantity);
      return existing || item;
    }));
    assert.doesNotMatch(result.message || "", /problem adding|problema al agregar|could not add|no pude agregar/i);
  });
}

for (const [message, response, removals] of [
  ["Don't add more chairs; they are the same chairs.", "I did not add any chairs.", []],
  ["Do not add a table.", "Done, your inventory is unchanged.", []],
  ["Remove the table. Keep the chairs.", "Done, removed the table.", [{ name: table.name }]],
  ["Clear all items.", "Done, cleared everything.", "all"],
  ["Correct the chairs to 2 in total.", "You already have 2 chairs.", []],
  ["Add something, but I don't know what.", "What item would you like?", []],
  ["Add -3 chairs.", "Negative quantities are not valid.", []],
  ["Add 0 chairs.", "Please provide a positive quantity.", []],
  ["Add a sofa. What size should I choose?", "What size is your sofa?", []],
  ["Maybe add a table.", "Which table do you mean?", []],
] as const) {
  test(`valid English empty additions: ${message}`, async () => {
    const removeItems = removals === "all" ? "all" : [...removals];
    const { result, calls } = await run(message, [{ message: response, newItems: [], removeItems }], false);
    assert.equal(calls, 1);
    assert.equal(result.message, response);
    assert.deepEqual(apply([chair, table], result), removeItems === "all" ? [] : removeItems.length ? [chair] : [chair, table]);
  });
}

test("genuine missing addition recovers once and adopts replacement removals and metadata together", async () => {
  const { result, calls } = await run("Agrega 2 sillas de comedor.", [
    { message: "Agregué 2 sillas.", newItems: [], isComplete: true },
    { message: "Ahora tienes 2 sillas.", newItems: [chair], removeItems: [{ name: chair.name }], isComplete: false },
  ]);
  assert.equal(calls, 2);
  assert.deepEqual(apply([chair, table], result), [table, chair]);
  assert.equal(result.isComplete, false);
});

test("mixed removal and addition failure recovers the whole transaction", async () => {
  const { result, calls } = await run("Remove the table. Add 2 more chairs, now 4 in total.", [
    { message: "Removed the table. I added 2 chairs.", newItems: [], removeItems: [{ name: table.name }] },
    { message: "Removed the table and added 2 chairs.", newItems: [chair], removeItems: [{ name: table.name }] },
  ], false);
  assert.equal(calls, 2);
  assert.deepEqual(apply([chair, table], result), [chair, chair]);
});

for (const isSpanish of [true, false]) {
  for (const recovery of [
    { message: "I added the chairs.", newItems: [], isComplete: true },
    new Error("Synthetic private provider failure"),
  ]) {
    test(`failed recovery is truthful and bounded (${isSpanish ? "es" : "en"}, ${recovery instanceof Error ? "throw" : "empty"})`, async () => {
      const { result, calls } = await run("Add 2 chairs.", [
        { message: "I added the chairs.", newItems: [], isComplete: true },
        recovery,
      ], isSpanish);
      assert.equal(calls, 2);
      assert.deepEqual(apply([chair, table], result), [chair, table]);
      assert.equal(result.isComplete, false);
      assert.match(result.message || "", isSpanish ? /no se modificó/ : /was not changed/);
      assert.doesNotMatch(result.message || "", /I added|private/);
    });
  }
}

test("recovery may legitimately ask a clarification without a false failure warning", async () => {
  const { result, calls } = await run("Add a piano.", [
    { message: "I added your piano.", newItems: [] },
    { message: "Is the piano upright or grand?", newItems: [] },
  ], false);
  assert.equal(calls, 2);
  assert.match(result.message || "", /upright or grand/);
  assert.deepEqual(apply([chair], result), [chair]);
});

test("Clara rejects negative, zero, and fractional provider quantities", () => {
  for (const quantity of [-3, 0, 1.5]) {
    assert.equal(isClaraResponse({ message: "Added.", newItems: [{ ...chair, quantity }] }), false);
  }
  assert.equal(isClaraResponse({ message: "Added.", newItems: [chair] }), true);
});

test("live report fails misleading replies even when quantities passed", () => {
  for (const scenario of recorded) {
    assert.equal(replyQualityWarnings({ ...scenario, status: "PASS" }).length, 1);
    assert.equal(replyQualityWarnings({ ...scenario, status: "PASS", response: scenario.response.split("\n\n⚠️")[0] }).length, 0);
  }
  for (const response of ["Done! I added the chairs.", "¡Listo! Agregué las sillas."]) {
    assert.equal(replyQualityWarnings({ status: "PASS", message: "Add chairs.", response, additions: [] }).length, 1);
  }
  assert.equal(replyQualityWarnings({ status: "PASS", message: "Same chairs.", response: "I did not add any chairs.", additions: [] }).length, 0);
});
