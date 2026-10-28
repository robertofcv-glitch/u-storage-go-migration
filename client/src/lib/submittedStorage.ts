import { quoteBrowserSession as sessionStorage } from "./quoteBrowserSession";

export function rememberStorageReceipt(result: { reference: string; storageReceipt?: string }) {
  if (result.storageReceipt)
    sessionStorage.setItem(`quote_storage_receipt_${result.reference}`, result.storageReceipt);
}
