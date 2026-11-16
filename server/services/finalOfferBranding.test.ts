import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { simpleParser } from "mailparser";
import { visualFinalOfferEmail } from "./visualFinalOfferEmail";
import { visualFinalOfferEmailV6 } from "./visualFinalOfferEmailV6";
import { buildMime } from "./supportInboxMime";

const TRUCK_CID = "u-storage-go-truck@u-storage-go";
const TRUCK_PATH = path.resolve("server/assets/qr-truck-cartoon.png");

function offer(overrides: { hostedUrl?: string | null; name?: string } = {}): any {
  return {
    quoteId: "Q-SYNTH-42",
    version: 6,
    amount: "18450.00",
    currency: "MXN",
    deadline: "2035-03-08T18:00:00.000Z",
    paymentRequest: {
      instructions: "Verifica la revisión, el importe y la vigencia antes de pagar.",
      hostedUrl: overrides.hostedUrl === undefined ? "https://payments.example.test/session/42" : overrides.hostedUrl,
    },
    snapshot: {
      communicationVersion: 6,
      contractMode: "common_policy",
      customerDashboardUrl: "https://app.example.test/dashboard/quotes/Q-SYNTH-42",
      serviceTimezone: "America/Mexico_City",
      agreedServiceStart: "2035-03-10T15:00:00.000Z",
      appointmentContext: { pickup: { city: "Ciudad de México", timezone: "America/Mexico_City" } },
      quote: {
        quoteNumber: "Q-SYNTH-42",
        contactName: overrides.name || "María Ortega",
        contactEmail: "maria@example.test",
        contactPhone: "55 5555 0199",
        fromAddress: "Calle Uno 12",
        toAddress: "Avenida Dos 45",
        moveDate: "2035-03-10",
      },
      details: { originAccess: "Piso 2", destinationAccess: "Elevador disponible", agreedHours: "08:00–12:00" },
      inventory: [],
      services: [],
      addOns: [],
      subtotal: "15905.17",
      taxes: "2544.83",
      fees: "0.00",
      policyVersion: "synthetic-v1",
      editorial: {},
      routeImage: { state: "unavailable" },
    },
  };
}

function mimeInput(html: string) {
  return {
    to: ["customer@example.test"], cc: [], subject: "Cotización final · prueba",
    body: "Vista previa sintética.", html, messageId: "<final-offer-branding@example.test>",
    references: [], attachments: [],
  };
}

test("v6 email has an approved payment CTA and readable safe fallback URL, with escaped customer data", () => {
  const html = visualFinalOfferEmailV6(offer({
    name: "María <script>alert(1)</script> & familia",
  }));
  assert.match(html, /href="https:\/\/payments\.example\.test\/session\/42"/);
  assert.match(html, />Abrir pago</);
  assert.match(html, /Enlace de pago de esta revisión/);
  assert.match(html, /https:\/\/payments\.example\.test\/session\/42/);
  assert.match(html, /María &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; familia/);
  assert.doesNotMatch(html, /<script>/);
  assert.throws(() => visualFinalOfferEmailV6(offer({ hostedUrl: "javascript:alert(1)" })), /enlace de pago HTTPS/);
});

test("v6 email without an attached payment URL clearly says it will be provided separately", () => {
  const html = visualFinalOfferEmailV6(offer({ hostedUrl: null }));
  assert.match(html, /El enlace de pago se proporcionará por separado/);
  assert.doesNotMatch(html, /Abrir pago|payments\.example\.test/);
});

test("MIME replaces the marked truck with a CID bound to only the hash-pinned local PNG", async () => {
  const html = visualFinalOfferEmailV6(offer());
  assert.match(html, /data-final-offer-truck="usg-go-v6"/);
  const attackerSrc = html.replace(
    /(<img data-final-offer-truck="usg-go-v6" )src="[^"]+"/,
    '$1src="https://untrusted.example.test/tracker.png"',
  );
  assert.notEqual(attackerSrc, html);
  const raw = await buildMime(mimeInput(attackerSrc));
  const parsed = await simpleParser(Buffer.from(raw, "base64url"), { skipImageLinks: true });
  const truck = parsed.attachments.find(attachment => attachment.cid?.includes(TRUCK_CID));
  assert.ok(truck, "expected one inline truck CID attachment");
  assert.equal(parsed.attachments.filter(attachment => attachment.cid?.includes(TRUCK_CID)).length, 1);
  assert.equal(truck.contentDisposition, "inline");
  assert.equal(truck.contentType, "image/png");
  const expected = readFileSync(TRUCK_PATH);
  assert.deepEqual(truck.content, expected);
  assert.equal(createHash("sha256").update(truck.content).digest("hex"),
    "10801f38e1eb56fb9ec266294ea9be5863a4f8e46bf6f55ed37e6e2d14729fb1");
  assert.match(String(parsed.html), new RegExp(`src="cid:${TRUCK_CID}"`));
  assert.doesNotMatch(String(parsed.html), /data:image\/png;base64,/);
  assert.doesNotMatch(String(parsed.html), /untrusted\.example\.test/);
  assert.doesNotMatch(String(parsed.html), /data-final-offer-truck/);
  const duplicate = html.replace("</body>", `<img data-final-offer-truck="usg-go-v6" src="https://untrusted.example.test/again.png"></body>`);
  await assert.rejects(buildMime(mimeInput(duplicate)), /Invalid U-Storage Go truck artwork marker/);
});

test("v5 renderer and MIME remain free of the v6 truck CID", async () => {
  const v5 = offer();
  v5.version = 5;
  v5.snapshot.communicationVersion = 5;
  const html = visualFinalOfferEmail(v5);
  assert.doesNotMatch(html, /data-final-offer-truck|qr-truck-cartoon/);
  const raw = await buildMime(mimeInput(html));
  const parsed = await simpleParser(Buffer.from(raw, "base64url"), { skipImageLinks: true });
  assert.doesNotMatch(String(parsed.html), /u-storage-go-truck@u-storage-go/);
  assert.equal(parsed.attachments.some(attachment => attachment.cid?.includes(TRUCK_CID)), false);
});
