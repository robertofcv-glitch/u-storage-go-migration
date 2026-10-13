import pg from "pg";
import { readdir, readFile, stat, mkdir, copyFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve, relative } from "node:path";
import { inventory, prepare } from "./prepare-fresh-launch.mjs";

// Only generic public runtime material is copied. Never scan private customer
// uploads, original archives or attached_assets as candidates for inclusion.
const root = resolve("client/public");
const output = ".migration-private/fresh-launch";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function list(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink())) throw new Error("Symlink requires explicit review");
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? list(join(dir, entry.name)) : [join(dir, entry.name)]))).flat();
}
process.umask(0o077);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
  await client.connect();
  const manifest = await inventory(client);
  const bundle = await prepare(client, manifest, manifest.digest);
  // This is a review candidate in memory, not an export before backup/asset approval.
  const refs = new Set();
  function visit(value, key = "") {
    if (typeof value === "string") {
      if (/image|media_url|logo|og_image/i.test(key) && /^(https?:\/\/|\/)/.test(value)) refs.add(value);
      for (const match of value.matchAll(/(?:src=["'])([^"']+)(?:["'])/g)) refs.add(match[1]);
    } else if (Array.isArray(value)) value.forEach(v => visit(v, key));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k,v]) => visit(v,k));
  }
  visit(bundle.data);
  const assets = [];
  for (const path of await list(root)) {
    const url = `/${relative(root,path)}`;
    const bytes = await readFile(path);
    const destination = join(output,"assets",relative(root,path));
    await mkdir(resolve(destination, ".."), { recursive: true, mode: 0o700 });
    await copyFile(path, destination);
    assets.push({ url, decision: "keep-public-runtime", bytes: bytes.length, sha256: sha(bytes) });
  }
  const blockers = [];
  for (const ref of refs) {
    if (ref.startsWith("/") && !ref.startsWith("//")) {
      const path = resolve(root, `.${ref.split("?")[0]}`);
      if (!path.startsWith(`${root}/`)) blockers.push({ ref, reason: "Invalid local asset path" });
      else {
        try { if (!(await stat(path)).isFile()) throw new Error(); }
        catch { blockers.push({ ref, reason: "Missing local setup asset" }); }
      }
    } else {
      const url = new URL(ref);
      if (url.protocol !== "https:" || !["images.unsplash.com"].includes(url.hostname)) {
        blockers.push({ ref, reason: "Unreviewed remote asset" }); continue;
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
        blockers.push({ ref, reason: "Remote image unavailable" }); continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const checksum = sha(bytes);
      await mkdir(`${output}/remote-assets`, { recursive: true, mode: 0o700 });
      await writeFile(`${output}/remote-assets/${checksum}`, bytes, { mode: 0o600 });
      assets.push({ url: ref, decision: "keep-public-image-reference-and-private-copy", bytes: bytes.length, sha256: checksum });
    }
  }
  const backupManifest = JSON.parse(await readFile(".migration/manifest.json", "utf8"));
  const backupVerified = sha(await readFile(".migration-private/production.dump")) === backupManifest.database_plaintext_sha256 &&
    sha(await readFile(".migration-private/supporting-files.tar.gz")) === backupManifest.supporting_archive_plaintext_sha256;
  await writeFile(`${output}/asset-review.json`, JSON.stringify({
    reviewedPublicRoot: "client/public", assets, blockers, backupVerified,
    excluded: ["attached_assets: unclassified source material/personal uploads", "brand: archived originals (public runtime variants retained)",
      "exports: prior generated exports", ".migration-private: source archives and private configuration",
      "PostgreSQL personal uploads: excluded partner_documents, quote_documents, quote_intake_attachments",
      "Browser local/session storage: not exported; fresh accounts create new state",
      "Gmail, Stripe, Twilio, Salesforce: no provider records exported or deleted"],
    approvalsNotGranted: ["production import", "publication", "outbound activation", "domain cutover"],
  }, null, 2), { mode: 0o600 });
  await writeFile(`${output}/manifest.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  await writeFile(`${output}/approval.json`, JSON.stringify({
    manifestDigest: manifest.digest, datasetDigest: bundle.datasetDigest,
    assetsReviewed: blockers.length === 0, backupVerified,
    scope: "private setup-only export and isolated rehearsal only",
  }, null, 2), { mode: 0o600 });
  await client.query("ROLLBACK");
  console.log(JSON.stringify({ publicAssets: assets.length, references: refs.size, backupVerified, assetBlockers: blockers }));
  if (blockers.length || !backupVerified) process.exitCode = 1;
} catch { console.error("Asset review failed; inspect private evidence. No source data modified."); process.exitCode = 1; }
finally { await client.end(); }
