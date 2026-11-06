import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { getCallerUserId } from "./authMiddleware";
import { resolvePlatformContext } from "./platformAccessPolicy";

export const PLATFORM_POLICY_STREAM_INTERVAL_MS = 750;
// Each connection is short-lived and the browser's EventSource reconnects after
// the advertised retry delay. Minutes-long open responses counted as request
// latency (p95 > 300 s) and kept autoscale instances busy for idle tabs.
// Authentication and the first policy read add ~0.5-0.8 s before this timer
// starts; 2.5 s connections measured ~3.0-3.3 s end to end, which still set the
// deployment's p95 above its 3 s alert. Keep the whole response near 2 s.
export const PLATFORM_POLICY_STREAM_LIFETIME_MS = 1_500;
export const platformPolicyRevision = (access: unknown) =>
  createHash("sha256").update(JSON.stringify(access)).digest("hex");

/** Notifications contain only an opaque revision, never grants or another
 * account's information. Reads use the common database, so separate instances
 * and tabs observe committed changes without an in-process event-bus dependency.
 * The stream never becomes a permission cache. */
export async function platformPolicyStream(req: Request, res: Response) {
  const userId = getCallerUserId(req);
  if (!userId) return res.sendStatus(401);
  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 500\n\n");
  let closed = false, revision: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { closed = true; if (timer) clearTimeout(timer); if (lifetime) clearTimeout(lifetime); };
  lifetime = setTimeout(() => { if (!closed) { stop(); res.end(); } }, PLATFORM_POLICY_STREAM_LIFETIME_MS);
  res.on("close", stop);
  const tick = async () => {
    try {
      // Another tab can change this session's explicit selection. Never replace
      // a missing/revoked selected role with another assignment.
      if (req.session?.reload) await new Promise<void>((resolve, reject) =>
        req.session.reload(error => error ? reject(error) : resolve()));
      const { access } = await resolvePlatformContext(userId, (req as any).session?.activePlatformRole);
      if (closed) return;
      const current = platformPolicyRevision(access);
      if (current !== revision) {
        revision = current;
        res.write(`event: policy\ndata: ${JSON.stringify({ revision })}\n\n`);
      } else res.write(": connected\n\n");
    } catch {
      // Failed verification cannot be mistaken for unchanged authorization.
      if (!closed) { res.write("event: unavailable\ndata: {}\n\n"); res.end(); }
      stop();
    } finally {
      if (!closed) timer = setTimeout(tick, PLATFORM_POLICY_STREAM_INTERVAL_MS);
    }
  };
  await tick();
}
