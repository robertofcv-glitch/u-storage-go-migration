import { useEffect, useState } from "react";
import { readQuoteReceipt } from "@/lib/quoteReceiptHistory";

/** A back/forward-cache restore can revive a mounted wizard after its draft
 * was submitted in a newer history entry. Retire that stale draft UI, too. */
export function useQuoteReceipt(surface: string) {
  const [receipt, setReceipt] = useState(() => readQuoteReceipt(surface));
  useEffect(() => {
    const restore = () => setReceipt(readQuoteReceipt(surface));
    restore();
    window.addEventListener("pageshow", restore);
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("popstate", restore);
    };
  }, [surface]);
  return [receipt, setReceipt] as const;
}
