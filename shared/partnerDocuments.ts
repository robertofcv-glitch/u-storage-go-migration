export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export function documentExpiry(expiresOn: string | null | undefined, today = new Date().toISOString().slice(0, 10)) {
  if (!expiresOn) return "none";
  if (expiresOn < today) return "expired";
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 30);
  return expiresOn <= limit.toISOString().slice(0, 10) ? "expiring" : "current";
}

// Examples only, not a legal checklist. Installing templates is always opt-in.
export const PARTNER_DOCUMENT_TEMPLATES = [
  ["person-identification", "Identificación personal", "Personal identification", "personnel", false],
  ["driving-license", "Licencia de conducir", "Driving license", "personnel", true],
  ["training-certificate", "Constancia de capacitación", "Training certificate", "personnel", true],
  ["incorporation", "Acta constitutiva", "Articles of incorporation", "company", false],
  ["power-of-attorney", "Poderes de representación", "Powers of attorney", "company", false],
  ["tax-registration", "Constancia de situación fiscal", "Tax registration", "company", false],
  ["business-address", "Comprobante de domicilio empresarial", "Business address", "company", false],
  ["liability-insurance", "Seguro de responsabilidad civil", "Liability insurance", "company", true],
  ["cargo-insurance", "Seguro de carga", "Cargo insurance", "company", true],
  ["permits", "Permisos de operación", "Operating permits", "company", true],
  ["agreements", "Convenios firmados", "Signed agreements", "company", false],
  ["safety", "Certificaciones de seguridad", "Safety certifications", "company", true],
  ["vehicle-invoice", "Factura / carta factura", "Vehicle invoice / invoice letter", "vehicle", false],
  ["registration", "Tarjeta de circulación", "Vehicle registration", "vehicle", true],
  ["vehicle-insurance", "Seguro y endosos", "Insurance and endorsements", "vehicle", true],
  ["emissions", "Verificación", "Emissions inspection", "vehicle", true],
  ["mechanical-inspection", "Revista / inspección físico-mecánica", "Physical-mechanical inspection", "vehicle", true],
  ["vehicle-tax", "Tenencia / refrendo", "Vehicle tax / renewal", "vehicle", true],
  ["ownership-lease", "Propiedad / arrendamiento", "Ownership / leasing", "vehicle", false],
  ["maintenance", "Facturas de mantenimiento / servicio", "Maintenance / service invoices", "vehicle", false],
] as const;
