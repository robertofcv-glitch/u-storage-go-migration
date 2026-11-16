import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { finalOfferPdf } from "../finalOfferPdf";
import { visualFinalOfferEmailV6 } from "./visualFinalOfferEmailV6";

/**
 * Opt-in, side-effect-free synthetic rendering except for writing two local
 * preview artifacts. No database reads, provider requests, or email sends.
 * Invoke from an existing TS runtime and inspect:
 *   generated-artifacts/quote-branding/final-offer-v6.synthetic.html
 *   generated-artifacts/quote-branding/final-offer-v6.synthetic.pdf
 */
export async function writeSyntheticFinalOfferV6Preview(outputDirectory = "generated-artifacts/quote-branding") {
  const preparedAt = "2026-01-19T18:00:00.000Z";
  const offer: any = {
    quoteId: "synthetic-preview-only",
    version: 3,
    amount: "18450.00",
    currency: "MXN",
    deadline: "2026-01-21T18:00:00.000Z",
    preparedAt,
    paymentRequest: {
      method: "hosted_link",
      instructions: "Verifica la revisión, el importe y la vigencia antes de pagar.",
      hostedUrl: "https://payments.example.invalid/preview-only",
    },
    snapshot: {
      communicationVersion: 6,
      contractMode: "common_policy",
      taxInclusiveTotal: false,
      paymentPolicy: true,
      policyVersion: "preview-2026",
      customerDashboardUrl: "https://app.example.invalid/preview-only",
      serviceTimezone: "America/Mexico_City",
      agreedServiceStart: "2026-02-04T15:00:00.000Z",
      fulfillment: { mode: "deferred_mover" },
      appointmentContext: {
        pickup: { city: "Ciudad de México", timezone: "America/Mexico_City" },
        destination: { city: "Querétaro", timezone: "America/Mexico_City" },
      },
      quote: {
        id: "synthetic-preview-only",
        quoteNumber: "USG-PREVIEW-042",
        contactName: "Mariana Ortega",
        contactEmail: "mariana@example.invalid",
        contactPhone: "55 5555 0101",
        fromAddress: "Colonia Del Valle, Benito Juárez, Ciudad de México",
        toAddress: "Centro Sur, Santiago de Querétaro, Querétaro",
        moveDate: "2026-02-04",
        moveAvailabilityStart: "2026-02-04",
        moveAvailabilityEnd: "2026-02-07",
        preferredMoveDates: ["2026-02-04", "2026-02-06"],
        blockedMoveDates: ["2026-02-05"],
        serviceMode: "moving",
        needsInsurance: true,
        needsPacking: true,
        needsUnpacking: false,
        needsBox: true,
      },
      details: {
        originAccess: "Piso 4; elevador de servicio; estacionamiento con altura limitada.",
        destinationAccess: "Piso 2; elevador disponible; acceso por calle lateral.",
        agreedHours: "08:00–14:00",
        specialRequirements: "Proteger una mesa de vidrio y coordinar acceso con recepción.",
      },
      inventory: [
        { itemName: "Sofá de tres plazas", quantity: 1, room: "Sala", category: "Muebles", notes: "Proteger esquinas" },
        { itemName: "Caja mediana", quantity: 18, room: "Recámara", category: "Cajas", notes: "Frágil: 3" },
      ],
      services: [{ name: "Packing service", nameEs: "Servicio de empaque" }],
      addOns: [{ name: "Furniture protection", nameEs: "Protección de muebles" }],
      subtotal: "15905.17",
      taxes: "2544.83",
      fees: "0.00",
      exclusions: "",
      terms: "",
      editorial: {},
      routeImage: { state: "unavailable", reason: "synthetic-preview" },
    },
  };
  const directory = path.resolve(outputDirectory);
  await mkdir(directory, { recursive: true });
  const htmlPath = path.join(directory, "final-offer-v6.synthetic.html");
  const pdfPath = path.join(directory, "final-offer-v6.synthetic.pdf");
  const [pdf] = await Promise.all([
    finalOfferPdf(offer, "es"),
    writeFile(htmlPath, visualFinalOfferEmailV6(offer), "utf8").then(() => null),
  ]);
  await writeFile(pdfPath, pdf);
  return { htmlPath, pdfPath };
}
