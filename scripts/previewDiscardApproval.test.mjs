import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPreviewDiscardApproval, previewDiscardOperation } from "./lib/preview-discard-approval.mjs";

test("preview approval stays private, target-bound and reloadable on restart", async t => {
  const root = await mkdtemp(join(tmpdir(), "preview-discard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = { datasetDigest: "a".repeat(64), manifestDigest: "b".repeat(64) };
  const receipt = { ...bundle, operation: previewDiscardOperation };
  const save = value => writeFile(join(root, "assisted-discard-approval.json"), JSON.stringify(value));

  assert.deepEqual(await readPreviewDiscardApproval(root, bundle),
    { approved: false, reason: "receipt_missing" });
  await save(receipt);
  assert.equal((await readPreviewDiscardApproval(root, bundle)).approved, true);
  // A fresh read (as on restart) retains approval without copying or reissuing it.
  assert.equal((await readPreviewDiscardApproval(root, bundle)).approved, true);
  for (const changed of [
    { datasetDigest: "c".repeat(64) },
    { manifestDigest: "d".repeat(64) },
    { operation: "quote-saving" },
  ]) {
    await save({ ...receipt, ...changed });
    assert.deepEqual(await readPreviewDiscardApproval(root, bundle),
      { approved: false, reason: "receipt_target_mismatch" });
  }
  await save(receipt);
  // A second workspace can contain identical code and prepared metadata but
  // cannot inherit local activation from the workspace where it was approved.
  const secondWorkspace = join(root, "second-workspace");
  await mkdir(secondWorkspace);
  assert.equal((await readPreviewDiscardApproval(secondWorkspace, bundle)).reason, "receipt_missing");
  await writeFile(join(root, "assisted-discard-approval.json"), "{invalid");
  await assert.rejects(readPreviewDiscardApproval(root, bundle), SyntaxError);
});
