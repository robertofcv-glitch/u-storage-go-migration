import type { QueryClient } from "@tanstack/react-query";

const eventKey = "account-lifecycle-change";
export const accountChoicesRetiredEvent = "account-choices-retired";
const relevant = (key: readonly unknown[]) => key[0] === "registered-account-options" ||
  key[0] === "partner-company-team" || key[0] === "partner-companies" ||
  typeof key[0] === "string" && /^\/api\/(admin\/(organization|companies|users)|impersonate\/current)/.test(key[0]);

export async function retireAccountChoices(qc: QueryClient) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(accountChoicesRetiredEvent));
  // Cancel first: an older request must never overwrite fresh lifecycle evidence.
  await qc.cancelQueries({ predicate: q => relevant(q.queryKey) });
  await qc.invalidateQueries({ predicate: q => relevant(q.queryKey) });
}

export function announceAccountLifecycle() {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(eventKey, crypto.randomUUID()); } catch { /* Focus still revalidates. */ }
}

export function observeAccountLifecycle(qc: QueryClient) {
  if (typeof window === "undefined") return;
  window.addEventListener("storage", event => {
    if (event.key === eventKey) void retireAccountChoices(qc);
  });
  window.addEventListener("focus", () => { void retireAccountChoices(qc); });
}
