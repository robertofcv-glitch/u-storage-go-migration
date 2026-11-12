import { useMemo, useState } from "react";
import type { ComponentProps } from "react";
import type RequestedSchedule from "@shared/requestedSchedule";
import { formatCalendarDate } from "@shared/cityTime";
import { Calendar } from "@/components/ui/calendar";
import { DayButton } from "react-day-picker";
import { es, enUS } from "date-fns/locale";
import "./requested-schedule-context.css";

type Lang = "es" | "en";

type RequestedScheduleContextProps = {
  schedule?: RequestedSchedule | null;
  lang: Lang;
};

type SavedDate = {
  key: string;
  date: Date;
};

const text = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;

function parseSavedDate(value: string | null | undefined): SavedDate | null {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])(.*)$/);
  if (!match) return null;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return null;

  return { key: `${yearText}-${monthText}-${dayText}`, date };
}

function safeDateLabel(value: string | null | undefined, lang: Lang) {
  const savedDate = parseSavedDate(value);
  if (!value) return text(lang, "No indicada", "Not specified");
  if (!savedDate) return text(lang, "Fecha no válida", "Invalid date");

  try {
    const dateLabel = formatCalendarDate(savedDate.key, lang);
    const timeMatch = value.match(/^\d{4}-\d{2}-\d{2}[T ](.+)$/);
    const time = timeMatch?.[1]?.trim();
    return time ? `${dateLabel} · ${time}` : dateLabel;
  } catch {
    return text(lang, "Fecha no válida", "Invalid date");
  }
}

function uniqueDates(values: string[] | null | undefined) {
  const byKey = new Map<string, Date>();
  for (const value of values ?? []) {
    const parsed = parseSavedDate(value);
    if (parsed) byKey.set(parsed.key, parsed.date);
  }
  return [...byKey.entries()].map(([key, date]) => ({ key, date }));
}

function ReadOnlyDayButton({
  day,
  modifiers,
  className,
  children,
  lang,
  ...props
}: ComponentProps<typeof DayButton> & { lang: Lang }) {
  const statuses = [
    modifiers.range_start || modifiers.range_end || modifiers.range_middle
      ? "availability"
      : null,
    modifiers.requested ? "requested" : null,
    modifiers.preferred ? "preferred" : null,
    modifiers.blocked ? "blocked" : null,
    modifiers.startKnown ? "startKnown" : null,
    modifiers.endKnown ? "endKnown" : null,
  ].filter((status): status is string => Boolean(status));

  const statusLabels = statuses.map(status => {
    switch (status) {
      case "availability": return text(lang, "intervalo disponible", "availability range");
      case "requested": return text(lang, "fecha solicitada", "requested date");
      case "preferred": return text(lang, "preferida", "preferred");
      case "blocked": return text(lang, "no disponible", "unavailable");
      case "startKnown": return text(lang, "inicio de disponibilidad guardado", "saved availability start");
      case "endKnown": return text(lang, "fin de disponibilidad guardado", "saved availability end");
      default: return "";
    }
  });
  const baseLabel = props["aria-label"] ?? new Intl.DateTimeFormat(lang, { dateStyle: "full" }).format(day.date);

  return (
    <button
      {...props}
      type="button"
      disabled
      onClick={undefined}
      tabIndex={-1}
      aria-label={`${baseLabel}${statusLabels.length ? `, ${statusLabels.join(", ")}` : ""}`}
      data-range-start={modifiers.range_start || modifiers.startKnown || undefined}
      data-range-end={modifiers.range_end || modifiers.endKnown || undefined}
      data-range-middle={modifiers.range_middle || undefined}
      data-requested={modifiers.requested || undefined}
      data-preferred={modifiers.preferred || undefined}
      data-blocked={modifiers.blocked || undefined}
      className={`requested-schedule-day ${className ?? ""}`}
    >
      <span className="requested-schedule-day-number">{children}</span>
      <span className="requested-schedule-day-markers" aria-hidden="true">
        {modifiers.requested && <span className="requested-schedule-marker is-requested">R</span>}
        {modifiers.preferred && <span className="requested-schedule-marker is-preferred">P</span>}
        {modifiers.blocked && <span className="requested-schedule-marker is-blocked">×</span>}
        {modifiers.startKnown && !modifiers.range_start && <span className="requested-schedule-marker is-boundary">I</span>}
        {modifiers.endKnown && !modifiers.range_end && <span className="requested-schedule-marker is-boundary">F</span>}
      </span>
    </button>
  );
}

export function RequestedScheduleContext({ schedule, lang }: RequestedScheduleContextProps) {
  const saved = schedule ?? {};
  const start = parseSavedDate(saved.availabilityStart);
  const end = parseSavedDate(saved.availabilityEnd);
  const requested = parseSavedDate(saved.requestedDate);
  const preferred = useMemo(() => uniqueDates(saved.preferredDates), [saved.preferredDates]);
  const blocked = useMemo(() => uniqueDates(saved.blockedDates), [saved.blockedDates]);
  const rangeIsComplete = Boolean(start && end && start.key <= end.key);

  const knownDates = useMemo(() => {
    const dates = [
      start?.date,
      end?.date,
      requested?.date,
      ...preferred.map(item => item.date),
      ...blocked.map(item => item.date),
    ].filter((date): date is Date => Boolean(date));
    return dates;
  }, [start?.key, end?.key, requested?.key, preferred, blocked]);

  const initialMonth = useMemo(
    () => knownDates.length ? new Date(Math.min(...knownDates.map(date => date.getTime()))) : undefined,
    [knownDates],
  );
  const [visibleMonth, setVisibleMonth] = useState<Date>();
  const selectedRange = rangeIsComplete && start && end
    ? { from: start.date, to: end.date }
    : undefined;
  const formatters = useMemo(() => ({
    formatCaption: (date: Date) => new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" }).format(date),
    formatWeekdayName: (date: Date) => new Intl.DateTimeFormat(lang, { weekday: "short" }).format(date),
  }), [lang]);

  const incompleteRange = Boolean(saved.availabilityStart || saved.availabilityEnd) && (!start || !end);
  const hasDateEvidence = knownDates.length > 0;

  return (
    <section
      aria-label={text(lang, "Contexto del horario solicitado", "Requested schedule context")}
      className="requested-schedule-context"
      data-testid="requested-schedule-context"
    >
      <header className="requested-schedule-header">
        <div>
          <p className="requested-schedule-eyebrow">{text(lang, "Disponibilidad compartida", "Customer availability")}</p>
          <h3>{text(lang, "Solicitud del cliente", "Customer request")}</h3>
        </div>
        <span className="requested-schedule-not-booking">{text(lang, "No es una cita", "Not a booking")}</span>
      </header>

      <div className="requested-schedule-content">
        <div className="requested-schedule-calendar-column">
          <div className="requested-schedule-range-summary" aria-label={text(lang, "Intervalo de disponibilidad guardado", "Saved availability range")}>
            <div className="requested-schedule-range-item">
              <span>{text(lang, "Desde", "From")}</span>
              <strong>{safeDateLabel(saved.availabilityStart, lang)}</strong>
            </div>
            <div className="requested-schedule-range-item">
              <span>{text(lang, "Hasta", "Through")}</span>
              <strong>{safeDateLabel(saved.availabilityEnd, lang)}</strong>
            </div>
          </div>

          {hasDateEvidence ? (
            <Calendar
              aria-label={text(lang, "Calendario de disponibilidad solicitada, solo lectura", "Requested availability calendar, read only")}
              className="requested-schedule-calendar"
              mode="range"
              selected={selectedRange}
              onSelect={() => { /* Read-only controlled selection. */ }}
              locale={lang === "es" ? es : enUS}
              month={visibleMonth ?? initialMonth}
              onMonthChange={setVisibleMonth}
              numberOfMonths={1}
              showOutsideDays={false}
              disabled={() => true}
              modifiers={{
                requested: requested ? [requested.date] : [],
                preferred: preferred.map(item => item.date),
                blocked: blocked.map(item => item.date),
                startKnown: start ? [start.date] : [],
                endKnown: end ? [end.date] : [],
              }}
              modifiersClassNames={{
                requested: "is-requested",
                preferred: "is-preferred",
                blocked: "is-blocked",
                startKnown: "is-start-known",
                endKnown: "is-end-known",
              }}
              formatters={formatters}
              components={{ DayButton: props => <ReadOnlyDayButton {...props} lang={lang} /> }}
            />
          ) : (
            <div className="requested-schedule-calendar-empty">
              <span className="requested-schedule-empty-mark" aria-hidden="true">—</span>
              <p>{text(lang, "No se guardaron fechas válidas para mostrar.", "No valid dates were saved to display.")}</p>
            </div>
          )}

          {incompleteRange && (
            <p className="requested-schedule-note">
              {text(
                lang,
                "El registro histórico no permite reconstruir el intervalo completo; las fechas faltantes o no válidas no se estiman.",
                "The historical record does not contain enough valid information to reconstruct the full range; missing or invalid dates are not estimated.",
              )}
            </p>
          )}
          {start && end && start.key > end.key && <p className="requested-schedule-note">
            {text(lang, "El fin guardado precede al inicio; no se interpreta como un intervalo disponible.", "The saved end precedes the start; it is not interpreted as an availability range.")}
          </p>}

          <div className="requested-schedule-legend" aria-label={text(lang, "Leyenda del calendario", "Calendar legend")}>
            {rangeIsComplete && <span className="requested-schedule-legend-item"><i className="requested-schedule-legend-swatch is-range" />{text(lang, "Intervalo disponible", "Available range")}</span>}
            {requested && <span className="requested-schedule-legend-item"><i className="requested-schedule-legend-swatch is-requested">R</i>{text(lang, "Fecha solicitada", "Requested date")}</span>}
            {preferred.length > 0 && <span className="requested-schedule-legend-item"><i className="requested-schedule-legend-swatch is-preferred">P</i>{text(lang, "Preferida", "Preferred")}</span>}
            {blocked.length > 0 && <span className="requested-schedule-legend-item"><i className="requested-schedule-legend-swatch is-blocked">×</i>{text(lang, "No disponible", "Unavailable")}</span>}
            {incompleteRange && <span className="requested-schedule-legend-item"><i className="requested-schedule-legend-swatch is-boundary">{start ? "I" : "F"}</i>{text(lang, "Extremo guardado", "Saved endpoint")}</span>}
          </div>
        </div>

        <aside className="requested-schedule-details" aria-label={text(lang, "Detalles de la solicitud", "Request details")}>
          <div className="requested-schedule-detail requested-schedule-detail-primary">
            <span>{text(lang, "Hora solicitada", "Requested time")}</span>
            <strong>{saved.requestedTime?.trim() || text(lang, "Desconocido", "Unknown")}</strong>
            <small>{text(lang, "Zona horaria", "Time zone")}: {saved.timezone?.trim() || text(lang, "No indicada", "Not specified")}</small>
          </div>
          <div className="requested-schedule-detail">
            <span>{text(lang, "Fecha puntual solicitada", "Specific requested date")}</span>
            <strong>{safeDateLabel(saved.requestedDate, lang)}</strong>
          </div>
          <p className="text-xs">{text(lang, "Fechas preferidas", "Preferred dates")}: {saved.preferredDates === undefined ? text(lang, "Desconocidas", "Unknown") : saved.preferredDates.length ? saved.preferredDates.map(value => safeDateLabel(value, lang)).join(" · ") : text(lang, "Ninguna indicada", "None specified")}</p>
          <p className="text-xs">{text(lang, "Fechas no disponibles", "Unavailable dates")}: {saved.blockedDates === undefined ? text(lang, "Desconocidas", "Unknown") : saved.blockedDates.length ? saved.blockedDates.map(value => safeDateLabel(value, lang)).join(" · ") : text(lang, "Ninguna indicada", "None specified")}</p>
          <p className="requested-schedule-guidance">
            {text(
              lang,
              "Estas son preferencias del cliente. La propuesta para Mover y la cita comercial final se registran por separado.",
              "These are the customer's preferences. The Mover proposal and final commercial appointment are recorded separately.",
            )}
          </p>
        </aside>
      </div>
    </section>
  );
}

export default RequestedScheduleContext;
