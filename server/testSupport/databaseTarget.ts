import { readFileSync, statSync } from "node:fs";

/** Only the ephemeral runner may select a database for a test process. */
export function assertIsolatedTestTarget(env: NodeJS.ProcessEnv): void {
  const fail = () => { throw new Error("Unsafe test database target. Run npm test to use a fresh local fixture database."); };
  if (env.NODE_ENV !== "test" || env.MIGRATION_MODE !== "true" || !env.ISOLATED_TEST_MANIFEST) return fail();
  let manifest: unknown;
  try {
    const stat = statSync(env.ISOLATED_TEST_MANIFEST);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) return fail();
    manifest = JSON.parse(readFileSync(env.ISOLATED_TEST_MANIFEST, "utf8"));
  } catch { return fail(); }
  if (!manifest || typeof manifest !== "object" || !("url" in manifest) || !("runId" in manifest)) return fail();
  if (typeof manifest.url !== "string" || typeof manifest.runId !== "string" ||
      !/^[a-f0-9]{32}$/.test(manifest.runId) || manifest.url !== env.DATABASE_URL ||
      manifest.url !== env.TEST_DATABASE_URL) return fail();
  let url: URL;
  try { url = new URL(manifest.url); } catch { return fail(); }
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
      !url.port || url.port === "5432" || url.username !== "fixture_runner" ||
      url.password || url.search || url.hash ||
      !new RegExp(`^/fixture_${manifest.runId}_[0-9]+$`).test(url.pathname)) return fail();
}
