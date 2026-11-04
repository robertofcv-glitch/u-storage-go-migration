import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { getAccountDatabase, closeAccountDatabase, pool } from "./db";
import { generateQuotePdf } from "./pdfService";

test("referenced runtime brand assets decode and legacy quotes generate PDFs under either requested language", async () => {
  process.env.CLERK_ACCOUNT_MODE = "existing-platform";
  const writer = getAccountDatabase();
  try {
    for (const asset of ["brand/v1/logos/official-reverse.svg", "brand/qr-truck-cartoon.webp"]) {
      const bytes = await readFile(`client/public/${asset}`);
      const image = await sharp(bytes).metadata();
      assert.ok(image.width && image.height, `${asset} must be a decodable runtime asset`);
    }
    await writer.execute(sql`INSERT INTO quotes(id, quote_number, from_address, to_address, home_size, service_mode)
      VALUES ('pdf-brand-fixture', 'PDF-BRAND-FIXTURE', 'Synthetic origin', 'Synthetic destination', 'studio', 'general_move')`)
      .catch(error => { throw new Error(`Synthetic PDF setup failed: ${error.cause?.message || error.message}`); });
    for (const language of ["es", "en"] as const) {
      const pdf = await generateQuotePdf("pdf-brand-fixture", language);
      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
      assert.ok(pdf.length > 3000, "full quote PDF must include embedded branding and content");
    }
  } finally {
    await closeAccountDatabase();
    await pool.end();
  }
});
