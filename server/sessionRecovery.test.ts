import test from "node:test";
import assert from "node:assert/strict";
import { SessionRecovery, authenticationRequired, isPrivateSessionPath } from "../client/src/lib/sessionRecovery";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
function harness() {
  let session: string | null = "old";
  const calls = { retired: 0, logout: [] as string[], home: 0, checks: 0, broadcast: 0 };
  let check = async () => new Response("{}", { status: 401 });
  let signOut = async () => {};
  const recovery = new SessionRecovery({
    session: () => session,
    revalidate: () => { calls.checks++; return check(); },
    signOut: async id => { calls.logout.push(id); await signOut(); },
    retire: () => { calls.retired++; },
    home: () => { calls.home++; },
    broadcast: () => { calls.broadcast++; },
  });
  return { recovery, calls, setSession(id: string | null) { session = id; recovery.newSession(); },
    setCheck(fn: typeof check) { check = fn; }, setSignOut(fn: typeof signOut) { signOut = fn; } };
}

test("only authentication 401s are expiry candidates; restrictions, 403 and 503 remain honest", async () => {
  for (const status of [200, 403, 409, 503]) assert.equal(await authenticationRequired(new Response("{}", { status })), false);
  assert.equal(await authenticationRequired(new Response('{"code":"ACCOUNT_UNAVAILABLE"}', { status: 401 })), false);
  assert.equal(await authenticationRequired(new Response("{}", { status: 401 })), true);
  for (const path of ["/dashboard", "/dashboard/quotes/1", "/mover/dashboard", "/admin/dashboard", "/account/security"])
    assert.equal(isPrivateSessionPath(path), true);
  for (const path of ["/", "/sign-in/sso-callback", "/sign-up", "/quote-access", "/admin-invitation", "/mover/invitations/abc"])
    assert.equal(isPrivateSessionPath(path), false);
});

test("simultaneous failures share one check and sign-out; original writes are not replayed", async () => {
  const h = harness(), pending = deferred<Response>();
  h.setCheck(() => pending.promise);
  const a = h.recovery.recover("old"), b = h.recovery.recover("old");
  assert.equal(a, b);
  pending.resolve(new Response("{}", { status: 401 }));
  await a;
  assert.deepEqual(h.calls, { retired: 1, checks: 1, logout: ["old"], home: 1, broadcast: 1 });
});

test("refresh disambiguates stale 401, verification/permission and temporary service failures", async () => {
  for (const status of [200, 403, 409, 503]) {
    const h = harness();
    h.setCheck(async () => new Response("{}", { status }));
    await h.recovery.recover("old");
    assert.equal(h.calls.logout.length, 0);
    assert.equal(h.recovery.state, status === 503 ? "unavailable" : "ready");
  }
  const h = harness();
  h.setCheck(async () => { throw new TypeError("offline"); });
  await h.recovery.recover("old");
  assert.equal(h.recovery.state, "unavailable");
  h.setCheck(async () => new Response("{}"));
  await h.recovery.retry();
  assert.equal(h.recovery.state, "ready");
});

test("a prior-session 401 or slow revalidation cannot sign out a new login", async () => {
  const h = harness(), pending = deferred<Response>();
  h.setCheck(() => pending.promise);
  const work = h.recovery.recover("old");
  h.setSession("new");
  pending.resolve(new Response("{}", { status: 401 }));
  await work;
  assert.equal(h.calls.logout.length, 0);
  assert.equal(h.recovery.state, "ready");
  const late = deferred<Response>();
  const wrapped = h.recovery.wrapFetch((() => late.promise) as typeof fetch, "https://app.test");
  const response = wrapped("/api/private");
  h.setSession("newer");
  late.resolve(new Response("{}", { status: 401 }));
  await assert.rejects(response, { name: "AbortError" });
  assert.equal(h.calls.logout.length, 0);
});

test("incomplete provider logout stays retired and retries without falsely returning home", async () => {
  const h = harness();
  h.setSignOut(async () => { throw new TypeError("offline"); });
  await h.recovery.recover("old", true);
  assert.equal(h.recovery.state, "unavailable");
  assert.equal(h.calls.home, 0);
  const wrapped = h.recovery.wrapFetch(fetch, "https://app.test");
  await assert.rejects(wrapped("/api/private"), { name: "AbortError" });
  h.setSignOut(async () => {});
  await h.recovery.retry();
  assert.equal(h.calls.home, 1);
});

test("transport observes direct fetch and does not replay or accept late writes", async () => {
  const h = harness();
  let writes = 0;
  const wrapped = h.recovery.wrapFetch((async () => {
    writes++;
    return new Response("{}", { status: 401 });
  }) as typeof fetch, "https://app.test");
  await assert.rejects(wrapped("/api/private", { method: "POST" }), { name: "AbortError" });
  await h.recovery.recover("old");
  assert.equal(writes, 1);
  assert.equal(h.calls.logout.length, 1);
});

test("a body which resolves after retirement cannot deliver a mutation success", async () => {
  const h = harness(), body = deferred<any>();
  const res = new Response("{}");
  res.json = () => body.promise;
  const wrapped = h.recovery.wrapFetch((async () => res) as typeof fetch, "https://app.test");
  const response = await wrapped("/api/write", { method: "POST" });
  const read = response.json();
  h.setSession("new");
  body.resolve({ saved: true });
  await assert.rejects(read, { name: "AbortError" });
});

test("a healthy revalidation also retires reads from the old private tree", async () => {
  const h = harness(), pending = deferred<Response>();
  const wrapped = h.recovery.wrapFetch((() => pending.promise) as typeof fetch, "https://app.test");
  const old = wrapped("/api/private");
  h.setCheck(async () => new Response("{}"));
  await h.recovery.recover("old");
  pending.resolve(new Response('{"private":true}'));
  await assert.rejects(old, { name: "AbortError" });
  assert.equal(h.calls.logout.length, 0);
});
