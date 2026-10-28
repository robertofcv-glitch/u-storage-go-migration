import test from "node:test";
import assert from "node:assert/strict";
import { createUStorageReportedSizesAdapter, normalizeReportedSizesPayload } from "./ustorageReportedSizesService";

const branch = { id: "a", externalId: "19", googlePlaceId: "place-a", isActive: true, catalogStatus: "official" } as any;
const payload = { "19": { m: Object.fromEntries(Array.from({ length: 14 }, (_, i) =>
  [String(i), { me: i + 0.125, heig: i === 0 ? null : "2.4", available: false }])) } };
test("unfiltered official listing exposes all reported sizes including unavailable, without rental metadata", async () => {
  const urls: string[] = [];
  const adapter = createUStorageReportedSizesAdapter({ fetcher: async url => {
    urls.push(url); return Response.json(payload);
  } });
  const result = await adapter.getReportedSizes(branch);
  assert.equal(result.status, "reported"); assert.equal(result.options.length, 14);
  assert.equal(result.options[0].heightM, null);
  assert.equal(result.options[0].usableSizeM2, 0.125);
  assert.equal(result.coverage, "partial");
  assert.equal(result.limitation, "historical_and_unavailable_sizes_not_proven");
  assert.equal(urls.length, 1);
  const params = new URL(urls[0]).searchParams;
  assert.deepEqual([...params.entries()], [["loc", "19"], ["buscador", "true"]]);
  assert.equal("recommended" in result.options[0], false);
  assert.equal("reservationUrl" in result.options[0], false);
});
test("rejects wrong or mixed branches and explicit conflicting row identities", () => {
  for (const input of [{ "20": payload["19"] }, { ...payload, "20": {} },
    { "19": { m: { "1": { me: 5, branchGooglePlaceId: "another" } } } }]) {
    assert.equal(normalizeReportedSizesPayload(input, branch).status, "wrong_branch");
    assert.deepEqual(normalizeReportedSizesPayload(input, branch).options, []);
  }
});
test("empty, invalid, decimal numeric representations and height variants remain honest", () => {
  assert.equal(normalizeReportedSizesPayload({}, branch).status, "empty");
  assert.equal(normalizeReportedSizesPayload({ "19": {} }, branch).status, "empty");
  for (const input of [null, [], "<html>", { "19": { m: null } }])
    assert.equal(normalizeReportedSizesPayload(input, branch).status, "format_error");
  const result = normalizeReportedSizesPayload({ "19": { m: {
    a: { me: "5,94", heig: 2.4 }, b: { me: 5.940000000000001, vol: 14.256 },
    c: { me: 5.94, heig: 3 }, d: { me: 0 }, e: { me: "Infinity" },
  } } }, branch);
  assert.equal(result.options.length, 2);
  assert.deepEqual(result.options.map(row => row.heightM), [2.4, 3]);
});
test("bounded single-flight caching keeps branch identities separate and isolates adapters", async () => {
  let calls = 0;
  const adapter = createUStorageReportedSizesAdapter({ fetcher: async () => { calls++; return Response.json(payload); } });
  await Promise.all([adapter.getReportedSizes(branch), adapter.getReportedSizes(branch)]);
  await adapter.getReportedSizes(branch);
  assert.equal(calls, 1);
  assert.equal((await adapter.getReportedSizes({ ...branch, externalId: "20" })).status, "wrong_branch");
  assert.equal(calls, 2);
  const other = createUStorageReportedSizesAdapter({ fetcher: async () => Response.json({}) });
  assert.equal((await other.getReportedSizes(branch)).status, "empty");
});
test("errors never become an invented complete catalog; zero cache allows explicit retry", async () => {
  const responses = [new Response("", { status: 429 }), new Response("bad json"),
    new Response("", { status: 503 }), Response.json(payload)];
  const adapter = createUStorageReportedSizesAdapter({ cacheMs: 0, fetcher: async () => responses.shift()! });
  for (const status of ["rate_limited", "unavailable", "unavailable", "reported"]) {
    const result = await adapter.getReportedSizes(branch);
    assert.equal(result.status, status); assert.equal(result.coverage, "partial");
  }
});
test("deadline abort and oversized responses fail safely instead of returning a truncated catalog", async () => {
  const timeout = createUStorageReportedSizesAdapter({ timeoutMs: 5, fetcher: async (_url, init) =>
    new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))) });
  assert.equal((await timeout.getReportedSizes(branch)).status, "unavailable");
  const oversized = createUStorageReportedSizesAdapter({ fetcher: async () => new Response("{}", {
    headers: { "content-length": String(3 * 1024 * 1024) },
  }) });
  assert.equal((await oversized.getReportedSizes(branch)).status, "format_error");
});
