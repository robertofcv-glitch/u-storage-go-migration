/** Keep an intent through HTTP failures and page reloads. Acknowledged success
 * clears it so a deliberate later send can receive a new identity. Only a hash
 * and random identity are stored; no message or recipient data is persisted. */
export async function sendWithIntent(url: string, payload: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify([url, payload]));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
    .map(b => b.toString(16).padStart(2, "0")).join("");
  const storageKey = `outbound-intent:${hash}`;
  const identity = sessionStorage.getItem(storageKey) || crypto.randomUUID();
  sessionStorage.setItem(storageKey, identity);
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": identity },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Delivery outcome needs review; retry retains the same identity");
  sessionStorage.removeItem(storageKey);
  return data;
}
