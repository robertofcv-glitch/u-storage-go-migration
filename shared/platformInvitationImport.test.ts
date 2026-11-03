import test from "node:test";
import assert from "node:assert/strict";
import { parsePlatformInvitationCsv as parse } from "./platformInvitationImport";
import { MAX_INVITATION_IMPORT_BYTES, MAX_INVITATION_IMPORT_ROWS } from "./platformInvitationImport";
import { PLATFORM_INVITATION_CSV_TEMPLATE, platformInvitationImportGuide } from "./platformInvitationImportDownloads";
import { STAFF_EMAIL_DOMAINS } from "./staffAccess";

const header = "fullName,email,roleSlug\n";
test("invitation CSV accepts BOM, reordered headers, quoted commas/newlines and normalized corporate email", () => {
  const result = parse('\uFEFFemail,roleSlug,fullName\r\nPERSON@U-STORAGE.COM.MX,sales,"Person, ""Example"""\r\n', ["sales"], []);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.rows, [{ line: 2, email: "person@u-storage.com.mx", roleSlug: "sales",
    fullName: 'Person, "Example"', errors: [] }]);
  assert.equal(parse('fullName;email;roleSlug\n"Person\nExample";p@u-storagelogistics.com;sales', ["sales"], []).rows[0].errors.length, 0);
});
test("every duplicate is blocked; pending emails, disallowed domains and roles remain invalid", () => {
  const result = parse(header + "One,p@u-storage.com.mx,sales\nTwo,P@U-STORAGE.COM.MX,sales\nOther,o@example.test,super_admin", ["sales"], ["p@u-storage.com.mx"]);
  assert.ok(result.rows.slice(0, 2).every(row => row.errors.includes("DUPLICATE_EMAIL") && row.errors.includes("PENDING_INVITATION_EXISTS")));
  assert.deepEqual(result.rows[2].errors, ["STAFF_EMAIL_NOT_ALLOWED", "ROLE_NOT_ASSIGNABLE"]);
});
test("CSV is bounded and malformed fields are rejected without partial import", () => {
  for (const [input, error] of [
    ["", "EMPTY"], [header, "EMPTY"], ["name,email,role\nA,a@u-storage.com.mx,sales", "INVALID_HEADERS"],
    [header + '"broken', "INVALID_CSV"], [header + 'One,p@u-storage.com.mx,sales,extra', "INVALID_CSV"],
    [header + '"One"oops,p@u-storage.com.mx,sales', "INVALID_CSV"],
    ["a".repeat(262145), "TOO_LARGE"],
    [header + Array.from({ length: 101 }, (_, i) => `Person ${i},p${i}@u-storage.com.mx,sales`).join("\n"), "TOO_MANY_ROWS"],
  ]) assert.equal(parse(input, ["sales"], []).error, error);
  assert.equal(parse(header + Array.from({ length: 100 }, (_, i) => `Person ${i},p${i}@u-storage.com.mx,sales`).join("\n"), ["sales"], []).rows.length, 100);
});

test("download template is exactly a UTF-8 header, requires data, and round-trips escaped synthetic names", () => {
  assert.equal(PLATFORM_INVITATION_CSV_TEMPLATE, "fullName,email,roleSlug\r\n");
  assert.equal(new TextDecoder("utf-8", { fatal: true }).decode(new TextEncoder().encode(PLATFORM_INVITATION_CSV_TEMPLATE)), PLATFORM_INVITATION_CSV_TEMPLATE);
  assert.equal(parse(PLATFORM_INVITATION_CSV_TEMPLATE, ["operations"], []).error, "EMPTY");
  const filled = PLATFORM_INVITATION_CSV_TEMPLATE +
    '"José, ""Sintético""",synthetic@u-storagelogistics.com,operations\r\n' +
    'Zoë Sintética,synthetic@u-storage.com.mx,operations\r\n';
  const result = parse(new TextDecoder("utf-8", { fatal: true }).decode(new TextEncoder().encode(filled)), ["operations"], []);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.rows.map(({ fullName, errors }) => ({ fullName, errors })), [
    { fullName: 'José, "Sintético"', errors: [] }, { fullName: "Zoë Sintética", errors: [] },
  ]);
});

test("localized guide and copyable prompt document the live contract without recipients or stale roles", () => {
  const roles = [{ slug: "operations", name: "Operations" }, { slug: "custom_review", name: "Custom review" }];
  for (const language of ["es-MX", "en-US"]) {
    const es = language.startsWith("es");
    const guide = platformInvitationImportGuide(roles, language);
    assert.ok(guide.startsWith(es ? "# Preparar" : "# Prepare"));
    const prompt = guide.match(/```text\n([\s\S]*?)\n```/)?.[1];
    assert.ok(prompt);
    for (const content of [guide, prompt]) {
      for (const required of ["fullName,email,roleSlug", "120", "254", "UTF-8", ".csv", ".xlsx/.xls",
        `${MAX_INVITATION_IMPORT_ROWS}`, `${MAX_INVITATION_IMPORT_BYTES / 1024} KiB`, `${MAX_INVITATION_IMPORT_BYTES} bytes`,
        ...STAFF_EMAIL_DOMAINS, "custom_review", es ? "Operaciones: ` operations `" : "Operations: ` operations `"]) {
        assert.ok(content.includes(required), required);
      }
      for (const pattern of es
        ? [/no inventes/i, /único/i, /borrador o pendiente/i, /comillas/i]
        : [/do not invent/i, /unique/i, /draft or pending/i, /quote/i]) assert.match(content, pattern);
    }
    assert.match(prompt, es ? /por separado ANTES/ : /separately BEFORE/);
    assert.match(prompt, es ? /sin cercas Markdown, prosa/ : /without Markdown fences, prose/);
    assert.match(prompt, es ? /solicita las correcciones/ : /ask for the required corrections/);
    assert.match(guide, es ? /servicio de IA no aprobado/ : /unapproved AI service/);
    assert.match(guide, es ? /confirmación separada/ : /separate confirmation/);
    assert.match(guide, es ? /plantilla contiene solo el encabezado/ : /template contains only the/);
    const example = guide.match(/```csv\n([\s\S]*?)\n```/)?.[1];
    assert.ok(example);
    const parsed = parse(example, roles.map(role => role.slug), []);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.rows.length, 1);
    assert.ok(parsed.rows[0].errors.length > 0, "illustrative row must never be importable");
    assert.equal(parsed.rows[0].email, "replace-me@example.invalid");
    assert.match(guide, es ? /REEMPLAZAR TODOS LOS DATOS/ : /REPLACE ALL DATA/);
    const changed = platformInvitationImportGuide([{ slug: "new_exact_slug", name: "New role" }], language);
    assert.ok(changed.includes("New role: ` new_exact_slug `"));
    assert.ok(!changed.includes("custom_review"));
    assert.ok(!changed.includes("operations"));
  }
  const empty = platformInvitationImportGuide([], "en");
  assert.match(empty, /No assignable roles; stop/);
});

test("guide escaping preserves literal custom role labels without Markdown injection", () => {
  const guide = platformInvitationImportGuide([{ slug: "custom_role", name: "Review [team]\n| `code`" }], "en");
  assert.ok(guide.includes("Review \\[team\\] \\| \\`code\\`: ` custom_role `"));
});

test("documented name, email, domain and UTF-8 byte limits match importer behavior", () => {
  for (const domain of STAFF_EMAIL_DOMAINS) {
    assert.deepEqual(parse(header + `Élève,fixture@${domain},operations`, ["operations"], []).rows[0].errors, []);
    assert.ok(parse(header + `Élève,fixture@sub.${domain},operations`, ["operations"], []).rows[0].errors.includes("STAFF_EMAIL_NOT_ALLOWED"));
  }
  for (const [name, valid] of [["A", false], ["Áé", true], ["A".repeat(120), true], ["A".repeat(121), false]] as const) {
    assert.equal(parse(header + `${name},fixture@u-storage.com.mx,operations`, ["operations"], []).rows[0].errors.includes("NAME_INVALID"), !valid);
  }
  assert.ok(parse(header + `Synthetic,${"a".repeat(240)}@u-storage.com.mx,operations`, ["operations"], []).rows[0].errors.includes("EMAIL_INVALID"));
  assert.ok(parse(header + "Synthetic,fixture@u-storage.com.mx,Operations", ["operations"], []).rows[0].errors.includes("ROLE_NOT_ASSIGNABLE"));
  const row = "Synthetic,fixture@u-storage.com.mx,operations";
  const atLimit = header + row + " ".repeat(MAX_INVITATION_IMPORT_BYTES - Buffer.byteLength(header + row));
  assert.equal(Buffer.byteLength(atLimit), MAX_INVITATION_IMPORT_BYTES);
  assert.equal(parse(atLimit, ["operations"], []).error, undefined);
  assert.equal(parse(atLimit + "é", ["operations"], []).error, "TOO_LARGE");
  const multiByte = "é".repeat(MAX_INVITATION_IMPORT_BYTES / 2 + 1);
  assert.ok(multiByte.length < MAX_INVITATION_IMPORT_BYTES);
  assert.equal(parse(multiByte, ["operations"], []).error, "TOO_LARGE");
});
