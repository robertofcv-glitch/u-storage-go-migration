import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { refreshAfterDeletion } from "./adminDeletion";

test("user deletion retires an in-flight owner response and prunes shared cached choices", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const queryKey = ["/api/admin/organization/mover-owners"];
  const users = [{ id: "deleted" }, { id: "eligible" }];
  qc.setQueryData(queryKey, { users });
  let release!: (data: { users: typeof users }) => void;
  const pending = qc.fetchQuery({ queryKey,
    queryFn: () => new Promise<{ users: typeof users }>(resolve => { release = resolve; }) }).catch(() => undefined);
  try {
    await refreshAfterDeletion(qc, "users", "deleted");
    assert.deepEqual(qc.getQueryData(queryKey), { users: [{ id: "eligible" }] });
    release({ users });
    await pending;
    assert.deepEqual(qc.getQueryData(queryKey), { users: [{ id: "eligible" }] },
      "A late pre-deletion response cannot restore deleted choices");
    assert.equal(qc.getQueryState(queryKey)?.isInvalidated, true, "Opening either dialog must refresh authoritative choices");
  } finally { qc.clear(); }
});

test("deleting a company does not remove a legitimate eligible owner account", async () => {
  const qc = new QueryClient();
  const queryKey = ["/api/admin/organization/mover-owners"];
  const owners = { users: [{ id: "same-id" }] };
  qc.setQueryData(queryKey, owners);
  try {
    await refreshAfterDeletion(qc, "companies", "same-id");
    assert.deepEqual(qc.getQueryData(queryKey), owners);
  } finally { qc.clear(); }
});

test("paginated member choices cannot resurrect deleted users from a delayed response", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const queryKey = ["registered-account-options", "company", "name"];
  const data = { pageParams: [""], pages: [{ users: [{ id: "deleted" }, { id: "kept" }], nextCursor: null }] };
  qc.setQueryData(queryKey, data);
  let release!: (data: typeof data) => void;
  const pending = qc.fetchQuery({ queryKey, queryFn: () => new Promise<typeof data>(resolve => { release = resolve; }) }).catch(() => undefined);
  try {
    await refreshAfterDeletion(qc, "users", "deleted");
    release(data);
    await pending;
    assert.deepEqual((qc.getQueryData(queryKey) as typeof data).pages[0].users, [{ id: "kept" }]);
    assert.equal(qc.getQueryState(queryKey)?.isInvalidated, true);
  } finally { qc.clear(); }
});
