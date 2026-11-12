import { dayInZone } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";

/** Date-only input remains provisional until the pickup's real timezone is known. */
export function availabilityIsPast(start: string, timezone: string | null | undefined, now = new Date()): boolean {
  return Boolean(timezone && isValidTimezone(timezone) && start < dayInZone(now, timezone));
}

/** Human-readable field names; never expose entered values in error summaries. */
const labels: Record<string, [string, string]> = {
  fromAddress: ["Origen", "Pickup"],
  toAddress: ["Destino", "Destination"],
  availabilityStart: ["Fecha inicial", "Start date"],
  availabilityEnd: ["Fecha final", "End date"],
  preferredDates: ["Fechas preferidas", "Preferred dates"],
  blockedDates: ["Fechas no disponibles", "Unavailable dates"],
  homeSize: ["Tamaño de la mudanza", "Move size"],
  contactName: ["Nombre del cliente", "Customer name"],
  contactEmail: ["Correo de contacto", "Contact email"],
  contactPhone: ["Teléfono de contacto", "Contact phone"],
  name: ["Nombre de la cuenta", "Account name"],
  email: ["Correo de la cuenta", "Account email"],
  storage: ["Necesidades de almacenaje", "Storage needs"],
  needsInsurance: ["Seguro", "Insurance"],
  needsPacking: ["Empaque", "Packing"],
  needsUnpacking: ["Desempaque", "Unpacking"],
  needsBox: ["Cajas", "Boxes"],
  addOnIds: ["Servicios adicionales", "Additional services"],
  clientNotes: ["Notas del cliente", "Customer notes"],
};

export function quoteValidationMessages(errors: Record<string, unknown>, spanish: boolean): string[] {
  return Object.entries(errors).map(([field, error]) => {
    const label = labels[field]?.[spanish ? 0 : 1] || (spanish ? "Datos de la cotización" : "Quote details");
    const message = error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message : spanish ? "Revisa y completa este dato." : "Check and complete this field.";
    return `${label}: ${message}`;
  });
}

export function quoteValidationStep(field: string): string {
  if (field === "homeSize") return "inventory";
  if (["storage", "needsInsurance", "needsPacking", "needsUnpacking", "needsBox", "addOnIds"].includes(field)) return "services";
  if (field.startsWith("contact")) return "contact";
  if (field === "email" || field === "name") return "account";
  return "details";
}

export function quoteDateIssueMessage(message: string, spanish: boolean): string {
  if (!spanish) return message;
  const messages: Record<string, string> = {
    "Invalid calendar date": "Selecciona una fecha válida en el calendario.",
    "End date must be after start date": "La fecha final no puede ser anterior a la fecha inicial.",
    "Availability cannot exceed 14 calendar days": "El rango de disponibilidad no puede superar 14 días.",
    "Preferred dates must be unique": "No repitas las fechas preferidas.",
    "Blocked dates must be unique": "No repitas las fechas no disponibles.",
    "Dates must be within the availability range": "Elige fechas dentro del rango de disponibilidad.",
    "A preferred date cannot also be blocked": "Una fecha preferida no puede estar marcada como no disponible.",
    "At least one date must remain available": "Deja al menos un día disponible para la mudanza.",
  };
  return messages[message] || "Revisa las fechas de disponibilidad.";
}
