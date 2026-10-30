import PDFDocument from "pdfkit";
import sharp from "sharp";
import path from "node:path";
import { PLATFORM_PHONE } from "@shared/platformContact";
import { reservationSummarySections } from "./reservationSummarySections";
import type { ReservationSummaryData } from "./reservationSummaryData";

export function summaryFilename(reference: string, language: "es" | "en") {
  return `${language === "es" ? "Resumen" : "Summary"}_${reference.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) || "quote"}.pdf`;
}

export async function reservationSummaryPdf(data: ReservationSummaryData, language: "es" | "en"): Promise<Buffer> {
  const root = path.resolve("client/public/brand/v1");
  const logo = await sharp(path.join(root, "logos/official-reverse.svg")).png().toBuffer();
  const sections = reservationSummarySections(data, language);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margins: { top: 102, bottom: 55, left: 50, right: 50 },
      info: { Title: `${language === "es" ? "Resumen" : "Summary"} ${data.quote.quoteNumber || data.quote.id}`, Author: "U-Storage Go" } });
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    try {
      doc.registerFont("Body", path.join(root, "fonts/montserrat-regular.ttf"));
      doc.registerFont("Heading", path.join(root, "fonts/montserrat-semibold.ttf"));
      let page = 0;
      const header = () => {
        page++;
        doc.save().rect(0, 0, 612, 82).fill("#24152E");
        doc.image(logo, 50, 18, { fit: [170, 34] });
        doc.font("Body").fontSize(9).fillColor("white").text(language === "es" ? "Resumen de solicitud / reserva" : "Request / reservation summary", 50, 60, { width: 512, lineBreak: false });
        doc.restore();
        doc.save().font("Body").fontSize(8).fillColor("#6D6075").text(`U-Storage Go · ${PLATFORM_PHONE} · ${language === "es" ? "Página" : "Page"} ${page}`, 50, 755, { lineBreak: false });
        doc.restore(); doc.x = 50; doc.y = 102;
        doc.font("Body").fontSize(10).fillColor("#24152E");
      };
      doc.on("pageAdded", header); header();
      for (const section of sections) {
        if (doc.y > 680) doc.addPage();
        doc.font("Heading").fontSize(13).fillColor("#4E2069").text(section.title, { width: 512 }).moveDown(0.5);
        doc.font("Body").fontSize(10).fillColor("#24152E");
        for (const line of section.lines) {
          // PDFKit's flowing text handles even an individual multi-page note.
          doc.text(line, { width: 512, paragraphGap: 5 }).moveDown(0.35);
        }
        doc.moveDown(0.7);
      }
      doc.end();
    } catch (error) { doc.end(); reject(error); }
  });
}
