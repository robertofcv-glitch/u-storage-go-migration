import type RequestedSchedule from "@shared/requestedSchedule";
import { formatCalendarDate } from "@shared/cityTime";

type Lang = "es" | "en";

type RequestedScheduleContextProps = {
  schedule?: RequestedSchedule | null;
  lang: Lang;
};

const text = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;

function displayDate(value: string, lang: Lang) {
  try {
    return formatCalendarDate(value, lang);
  } catch {
    return value;
  }
}

function displayLocalDateTime(value: string, lang: Lang) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[T ](.+)$/);
  if (!match) return value;
  return `${displayDate(match[1], lang)} · ${match[2]}`;
}

function displayValue(value: string | null | undefined, lang: Lang) {
  if (!value) return text(lang, "Desconocido", "Unknown");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? displayDate(value, lang) : displayLocalDateTime(value, lang);
}

function Field({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`min-w-0 rounded-lg border border-[#e7dfe8] bg-[#fffdfa] px-3 py-2 ${className}`}>
      <dt className="text-[10px] font-bold uppercase tracking-[.14em] text-[#756879]">{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium text-[#291d30]">{value}</dd>
    </div>
  );
}

function dateList(values: string[] | undefined, lang: Lang) {
  if (!values) return text(lang, "Desconocido", "Unknown");
  if (values.length === 0) return text(lang, "Ninguna indicada", "None specified");
  return values.map(value => displayDate(value, lang)).join(" · ");
}

export function RequestedScheduleContext({ schedule, lang }: RequestedScheduleContextProps) {
  const value = schedule ?? {};
  const unknown = text(lang, "Desconocido", "Unknown");

  return (
    <section
      aria-label={text(lang, "Contexto de horario solicitado", "Requested schedule context")}
      className="overflow-hidden rounded-xl border border-[#ded4e0] bg-[#fbf8fb]"
      data-testid="requested-schedule-context"
    >
      <header className="border-b border-[#e7dfe8] px-4 py-3">
        <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#a64d0b]">
          {text(lang, "Evidencia de horario", "Schedule evidence")}
        </p>
        <h3 className="mt-1 text-sm font-semibold text-[#291d30]">
          {text(lang, "Solicitud del cliente", "Customer request")}
        </h3>
      </header>

      <dl className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
        <Field
          label={text(lang, "Fecha solicitada", "Requested date")}
          value={displayValue(value.requestedDate, lang)}
        />
        <Field
          label={text(lang, "Hora solicitada · tal como se guardó", "Requested time · exactly as saved")}
          value={value.requestedTime || unknown}
        />
        <Field
          label={text(lang, "Inicio de disponibilidad", "Availability start")}
          value={displayValue(value.availabilityStart, lang)}
        />
        <Field
          label={text(lang, "Fin de disponibilidad", "Availability end")}
          value={displayValue(value.availabilityEnd, lang)}
        />
        <Field
          label={text(lang, "Zona horaria", "Timezone")}
          value={value.timezone || unknown}
        />
        <Field
          label={text(lang, "Fechas preferidas", "Preferred dates")}
          value={dateList(value.preferredDates, lang)}
        />
        <Field
          label={text(lang, "Fechas no disponibles", "Unavailable dates")}
          value={dateList(value.blockedDates, lang)}
        />
      </dl>

      <div className="mx-3 mb-3 rounded-lg border border-[#ead8bf] bg-[#fff9ef] px-3 py-2.5">
        <p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#8b5a24]">
          {text(lang, "Solicitud original · no es cita final", "Original request · not a final appointment")}
        </p>
        <p className="mt-1 break-words text-sm font-semibold text-[#49351f]">
          {text(lang, "Preferencias, no acuerdo", "Preferences, not an agreement")}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-[#715d46]">
          {text(
            lang,
            "El intervalo propuesto al Mover y la cita final de Precio y fecha son evidencias distintas. No cambian esta solicitud.",
            "The proposed Mover interval and final appointment in Price and date are separate evidence. They do not change this request.",
          )}
        </p>
      </div>
    </section>
  );
}

export default RequestedScheduleContext;
