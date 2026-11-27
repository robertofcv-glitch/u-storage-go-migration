import { createHash } from "node:crypto";
import sharp from "sharp";

// One fixed variant. Never contains EXIF; never exposed except after source authorization.
// Cache is bounded by both bytes and item count; concurrent renders join the same work.
const cache = new Map<string, Buffer>();
const pending = new Map<string, Promise<Buffer>>();
let size = 0;
const MAX_BYTES = 16 * 1024 * 1024;
export async function dossierThumbnail(source: string, bytes: Buffer) {
  const key = `${source}:400x300-jpeg-v1:${createHash("sha256").update(bytes).digest("hex")}`;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const active = pending.get(key);
  if (active) return active;
  if (pending.size >= 4) throw new Error("Thumbnail capacity reached; retry later");
  const work = sharp(bytes, { limitInputPixels: 40_000_000 }).rotate()
    .resize(400, 300, { fit: "inside", withoutEnlargement: true }).jpeg().toBuffer().then(result => {
      while (cache.size >= 128 || size + result.length > MAX_BYTES) {
        const oldest = cache.keys().next().value;
        if (!oldest) break;
        size -= cache.get(oldest)!.length; cache.delete(oldest);
      }
      if (result.length <= MAX_BYTES) { cache.set(key, result); size += result.length; }
      return result;
    }).finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}
