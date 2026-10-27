import type { QueryClient } from "@tanstack/react-query";
import type { DeletionKind } from "@shared/adminDeletion";
import { announceAccountLifecycle, retireAccountChoices } from "./accountLifecycle";

/** Only canonical record details may be used as a cleanup return destination. */
export function deletionReturnPath(value: string | null) {
  return value && /^\/admin\/dashboard\/(users|companies)\/[A-Za-z0-9_-]+$/.test(value) ? value : null;
}

export async function refreshAfterDeletion(qc: QueryClient, kind: DeletionKind, id: string) {
  announceAccountLifecycle();
  await qc.cancelQueries({ queryKey: ["registered-account-options"] });
  qc.setQueriesData<any>({ queryKey: ["registered-account-options"] }, (old: any) => old ? {
    ...old, pages: old.pages?.map((page: any) => ({ ...page,
      users: page.users.filter((user: { id: string }) => kind !== "users" || user.id !== id),
    })),
  } : old);
  await retireAccountChoices(qc);
  if (kind === "users") {
    const queryKey = ["/api/admin/organization/mover-owners"];
    // Retire an in-flight pre-deletion response before pruning both dialogs'
    // shared cache. Normal invalidation below then obtains authoritative choices.
    await qc.cancelQueries({ queryKey });
    qc.setQueriesData<{ users: Array<{ id: string }> }>({ queryKey }, old =>
      old ? { ...old, users: old.users.filter(user => user.id !== id) } : old);
  }
  const target = `/api/admin/${kind}/${id}`;
  const deletedDetail = (key: readonly unknown[]) =>
    typeof key[0] === "string" && (key[0] === target || key[0].startsWith(`${target}/`) ||
      (kind === "quotes" && (key[0] === `/api/quotes/${id}/ratings`)));
  await qc.cancelQueries({ predicate: q => deletedDetail(q.queryKey) });
  qc.removeQueries({ predicate: q => deletedDetail(q.queryKey) });
  // API paths are single string keys: a prefix queryKey does not match subpaths.
  await qc.invalidateQueries({ predicate: q => {
    const key = q.queryKey[0];
    if (deletedDetail(q.queryKey)) return false;
    return key === "admin-deletion-preview" || key === "admin-quotes" ||
      (typeof key === "string" && (
        /^\/api\/admin\/(quotes|users|companies|organization)(\/|$)/.test(key) ||
        (kind !== "quotes" && /^\/api\/admin\/roles\/[^/]+\/users$/.test(key)) ||
        key === "/api/admin/stats" || key === "/api/admin/dashboard/stats" ||
        key.startsWith("/api/admin/assisted-quotes/")));
  } });
}
