import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const bodyHash = (raw: string) => createHash("sha256").update(raw).digest("hex");
export function verifyTokuSignature(header: unknown, eventId: unknown, secret: string | undefined, now = Date.now()): number | null {
  if (!secret || typeof header !== "string" || typeof eventId !== "string" || !/^[A-Za-z0-9_-]{8,148}={0,2}$/.test(eventId)) return null;
  const match = /^t=(\d{10}),[ \t]*s=([a-fA-F0-9]{64})$/.exec(header);
  if (!match) return null;
  const timestamp = Number(match[1]);
  // Toku can retry for ~1h40m; retries are not documented as re-signed.
  // Allow three hours of age, but only five minutes of future clock skew.
  const age = now / 1000 - timestamp;
  if (age > 3 * 3600 || age < -300) return null;
  const expected = createHmac("sha256", secret).update(`${match[1]}.${eventId}`).digest();
  return timingSafeEqual(expected, Buffer.from(match[2], "hex")) ? timestamp : null;
}
