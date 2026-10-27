import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const previewDiscardOperation = "owned-assisted-draft-discard-v1";

// Private runtime state is deliberately not carried by a source-code merge.
// Never fall back to a parent environment's operation approval.
export async function readPreviewDiscardApproval(directory, bundle) {
  let receipt;
  try {
    receipt = JSON.parse(await readFile(join(directory, "assisted-discard-approval.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { approved: false, reason: "receipt_missing" };
    throw error;
  }
  if (receipt.datasetDigest !== bundle.datasetDigest ||
      receipt.manifestDigest !== bundle.manifestDigest ||
      receipt.operation !== previewDiscardOperation) {
    return { approved: false, reason: "receipt_target_mismatch" };
  }
  return { approved: true, reason: "target_receipt_verified" };
}
