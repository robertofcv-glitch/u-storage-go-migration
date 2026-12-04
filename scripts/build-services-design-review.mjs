import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

// Compact, self-contained owner evidence. No live data, external URLs or scripts.
const root = "docs/evidence/services-commercial";
const pairs = [
  ["Resumen", "services-overview.jpg", "services-overview.jpg"],
  ["Preparación CX", "services-detail.jpg", "services-detail.jpg"],
  ["Revisión Operaciones", "service-operations-checklist.jpg", "service-operations-checklist.jpg"],
  ["Lista para servicio", "service-ready-waiting.jpg", "service-ready-waiting.jpg"],
  ["Kanban", "services-board-desktop.png", "services-board-desktop.jpg"],
  ["Detalle móvil", "services-mobile.jpg", "services-mobile.jpg"],
];
const image = async (file, caption) => {
  const data = await readFile(`${root}/${file}`);
  const thumbnail = execFileSync("magick", ["-", "-resize", "760x>", "-quality", "64", "jpg:-"], { input: data, maxBuffer: 5_000_000 });
  return `<figure><figcaption>${caption}</figcaption><img loading="lazy" alt="${caption}" src="data:image/jpeg;base64,${thumbnail.toString("base64")}"></figure>`;
};
const sections = [];
for (const [title, before, after] of pairs) {
  sections.push(`<section><h2>${title}</h2><div class="pair">${await image(`before/${before}`, `${title} · Antes`)}${await image(`after/${after}`, `${title} · Después`)}</div></section>`);
}
for (const [title, file] of [["En servicio", "in_progress.jpg"], ["Servicio realizado", "service_performed.jpg"], ["En pausa", "on_hold.jpg"], ["Ejecución móvil · error simulado", "execution-mobile.jpg"]]) {
  sections.push(`<section><h2>${title}</h2>${await image(`after/${file}`, `${title} · Después`)}</section>`);
}
await writeFile(`${root}/review.html`, `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Servicios · Comparación con Comercial</title><style>
*{box-sizing:border-box}body{margin:0;background:#faf8f5;color:#24152e;font:16px/1.5 system-ui,sans-serif}main{max-width:1500px;margin:auto;padding:24px}h1{font-size:clamp(24px,4vw,36px);margin:0}h2{font-size:21px}header,section,aside{margin-bottom:24px;border:1px solid #ded3e2;border-radius:12px;background:#fffdfa;padding:20px}header{border-top:4px solid #ff6c00}small,p{color:#6d6075}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}figure{min-width:0;margin:0}figcaption{font-weight:600;padding:8px 0}img{display:block;max-width:100%;height:auto;border:1px solid #ded3e2;border-radius:8px}li{margin:8px 0}code{color:#4e2069}@media(max-width:700px){main{padding:12px}.pair{grid-template-columns:1fr}header,section,aside{padding:14px}}
</style></head><body><main><header><small>Ruku Move · Servicios administrativos</small><h1>Servicios y Comercial: un mismo producto</h1><p>Antes y después en el dashboard real, con datos sintéticos y transporte aislado. No es evidencia de aceptación del sitio publicado.</p><p>Se conservan los seis pasos de CX, la revisión de Operaciones, Lista, los controles de ejecución y las protecciones financieras. No se publicaron cambios.</p></header>
<aside><h2>Revisión rápida después de fusionar</h2><ol><li>Si deseas revisar el sitio publicado, usa tu proceso habitual de republicación.</li><li>Abre Resumen y Servicios desde Operaciones y Experiencia del Cliente. Filtra, cambia Lista/Kanban, abre un servicio y vuelve.</li><li>Comprueba la referencia de servicio, la cotización de origen y los cuatro espacios de trabajo.</li><li>En un servicio de prueba aprobado, alterna secciones y espacios: el borrador debe conservarse. Guardar o progresar tiene efectos reales.</li><li>Compara registros existentes en preparación, Lista, ejecución, realizado, cerrado y pausa. No registres salidas ni finalizaciones solo para mirar el diseño.</li><li>Revisa detalles, archivos/historial y pagos con tu acceso habitual. El acuerdo original sigue separado de los cambios operativos.</li><li>Prueba 390px y zoom de escritorio al 200%, navegación con Tab y flechas. No se solicita SQL ni intervención de esquema.</li></ol></aside>${sections.join("")}</main></body></html>`);
console.log(`${root}/review.html`);
