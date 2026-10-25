import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { validateCompanyName, validateCompanyTableName } from "./companyNameValidation";

test("name write guards reject malformed explicit names but preserve partial updates and stored whitespace", async () => {
  const app = express();
  app.use(express.json());
  for (const field of ["name", "companyName"] as const) {
    app.post(`/${field}`, validateCompanyName(field, true), (req, res) => res.json(req.body));
    app.patch(`/${field}`, validateCompanyName(field), (req, res) => res.json(req.body));
  }
  app.post("/tables/:tableName", validateCompanyTableName, (req, res) => res.json(req.body));
  app.patch("/tables/:tableName", validateCompanyTableName, (req, res) => res.json(req.body));
  const server = app.listen(0);
  await new Promise<void>(resolve => server.on("listening", resolve));
  const { port } = server.address() as { port: number };
  try {
    for (const field of ["name", "companyName"]) {
      for (const method of ["POST", "PATCH"]) {
        for (const name of [null, "", "     ", "\t\n", 12, {}, []]) {
          const response = await fetch(`http://127.0.0.1:${port}/${field}`, {
            method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [field]: name }),
          });
          assert.equal(response.status, 400);
        }
        for (const name of ["Named Company", "  Padded Company  "]) {
          const response = await fetch(`http://127.0.0.1:${port}/${field}`, {
            method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [field]: name }),
          });
          assert.equal(response.status, 200);
          assert.equal((await response.json())[field], name);
        }
        const omitted = await fetch(`http://127.0.0.1:${port}/${field}`, {
          method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: "Unrelated update" }),
        });
        assert.equal(omitted.status, method === "POST" ? 400 : 200);
      }
    }
    for (const method of ["POST", "PATCH"]) {
      for (const body of [{ companyName: "   " }, { companyName: null }, {}, { companyName: "  Valid name  " }]) {
        const response = await fetch(`http://127.0.0.1:${port}/tables/mover_profiles`, {
          method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        assert.equal(response.status, "companyName" in body
          ? typeof body.companyName === "string" && body.companyName.trim() ? 200 : 400
          : method === "POST" ? 400 : 200);
      }
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
