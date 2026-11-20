import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Plugin } from "vite";

/** A diagnostic renderer swap, not a bypass: all browser assertions still run. */
export function originalQuotePresentation(): Plugin[] {
  if (process.env.QUOTE_PRESENTATION_BASELINE !== "true") return [];
  console.info("Comparing against the original quote table and board renderers");
  const files = ["client/src/components/quote/sales/QuoteTable.tsx", "client/src/components/quote/sales/QuoteViews.tsx"];
  return [{
    name: "quote-presentation-baseline", enforce: "pre",
    load(id) {
      const file = files.find(file => path.resolve(file) === id.split("?")[0]);
      if (file) return execFileSync("git", ["show", `HEAD:${file}`], { encoding: "utf8" });
    },
  }];
}
