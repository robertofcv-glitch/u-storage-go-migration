import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import express from "express";
import multer from "multer";
import axios from "axios";
import ExcelJS from "exceljs";
import { DOMImplementation, DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { createTokuLink } from "../shared/toku";

test("updated HTTP parsers accept JSON, nested forms and bounded multipart uploads", async () => {
  const app = express();
  app.use(express.json({ limit: "1kb" }));
  app.use(express.urlencoded({ extended: true, limit: "1kb" }));
  app.post("/body", (req, res) => res.json(req.body));
  app.post("/upload", multer({ storage: multer.memoryStorage(), limits: { fileSize: 32 } }).single("document"),
    (req, res) => res.json({ name: req.file?.originalname, text: req.file?.buffer.toString("utf8") }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseURL = `http://127.0.0.1:${address.port}`;
  try {
    const http = axios.create({ baseURL, proxy: false });
    assert.deepEqual((await http.post("/body", { quantity: 2 })).data, { quantity: 2 });
    assert.deepEqual((await http.post("/body", "items[chair]=2", {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    })).data, { items: { chair: "2" } });
    const form = new FormData();
    form.append("document", new Blob(["2 chairs"]), "inventory.txt");
    const upload = await fetch(`${baseURL}/upload`, { method: "POST", body: form });
    assert.equal(upload.status, 200);
    assert.deepEqual(await upload.json(), { name: "inventory.txt", text: "2 chairs" });
    const oversized = await fetch(`${baseURL}/body`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(2048) }),
    });
    assert.equal(oversized.status, 413);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("UUID override preserves CommonJS parent APIs and rejects truncated output buffers", async () => {
  const require = createRequire(import.meta.url);
  // These legacy parents still use require("uuid"), so an ESM-only override
  // would pass a vulnerability scan but break real spreadsheet/Google calls.
  for (const parent of ["exceljs", "googleapis-common", "gaxios"]) {
    const { v4, v5, validate } = createRequire(require.resolve(parent))("uuid");
    assert.equal(validate(v4()), true);
    assert.throws(() => v5("inventory", v5.DNS, new Uint8Array(8)), RangeError);
  }
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Inventory").addRow(["Chair", 2]);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(restored.getWorksheet("Inventory")?.getCell("A1").value, "Chair");
  assert.equal(restored.getWorksheet("Inventory")?.getCell("B1").value, 2);
});

test("XML fixes reject creation-time name injection and strict serializer injection", () => {
  const impl = new DOMImplementation();
  const doc = impl.createDocument(null, "inventory", null);
  assert.throws(() => doc.createElementNS("urn:inventory", "item\n><injected/>"));
  const doctype = impl.createDocumentType("inventory", "", "");
  doctype.name = "inventory><!--injected--";
  assert.throws(() => new XMLSerializer().serializeToString(doctype, { requireWellFormed: true }));
  const parsed = new DOMParser().parseFromString("<inventory><item>Chair</item></inventory>", "application/xml");
  assert.equal(parsed.getElementsByTagName("item")[0].textContent, "Chair");
});

test("Zod 4 form resolver validates errors and applies defaults before submission", async () => {
  const schema = z.object({ name: z.string().min(1), items: z.array(z.string()).default([]) });
  const resolver = zodResolver(schema);
  const options = { fields: {}, shouldUseNativeValidation: false };
  const valid = await resolver({ name: "Chair" }, undefined, options);
  assert.deepEqual(valid.values, { name: "Chair", items: [] });
  assert.deepEqual(valid.errors, {});
  const invalid = await resolver({ name: "" }, undefined, options);
  assert.equal(invalid.errors.name?.type, "too_small");
  assert.deepEqual(invalid.values, {});
});

test("Zod 4 preserves nested fiscal defaults for omitted Toku fiscal details", () => {
  const link = createTokuLink.parse({
    key: "00000000-0000-4000-8000-000000000001", customerName: "Synthetic customer",
    customerEmail: "synthetic@example.test", amount: "100.00", concept: "Synthetic move",
    expiresAt: "2035-01-01T00:00:00Z",
  });
  assert.deepEqual(link.fiscal, {
    rfc: "", razonSocial: "", regimenFiscal: "", codigoPostalFiscal: "", usoCfdi: "", billingEmail: "",
  });
});
