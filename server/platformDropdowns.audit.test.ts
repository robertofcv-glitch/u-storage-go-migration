import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

test("dropdown source audit permits only the private form bridge and catches direct and indirect native selectors", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "dropdown-audit-"));
  try {
    await mkdir(path.join(directory, "components/ui"), { recursive: true });
    await writeFile(path.join(directory, "components/ui/platform-select.tsx"), '<select data-platform-select-bridge="" aria-hidden="true" tabIndex={-1} />');
    const fixture = path.join(directory, "feature.tsx");
    const run = () => spawnSync(process.execPath, ["scripts/check-platform-dropdowns.mjs", directory], { encoding: "utf8" });
    await writeFile(fixture, "<PlatformSelect><option value=''>All</option></PlatformSelect>");
    assert.equal(run().status, 0);
    for (const source of ["<select />", "<select hidden />", 'React.createElement("select")', 'jsx("select", {})']) {
      await writeFile(fixture, source);
      const result = run();
      assert.equal(result.status, 1, source);
      assert.match(result.stderr, /browser-native selector/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
