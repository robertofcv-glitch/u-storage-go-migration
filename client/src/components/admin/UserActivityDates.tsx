import { useTranslation } from "react-i18next";
import { TIMEZONE_CONFIG } from "@shared/timezone";

export const userActivityHint = (spanish: boolean) => spanish
  ? "Última actividad registrada; no indica si está en línea ni representa un historial completo de navegación."
  : "Latest recorded activity; this is not live online status or a complete browsing history.";

export function UserActivityDates({ createdAt, lastActiveAt }: {
  createdAt?: string | null;
  lastActiveAt?: string | null;
}) {
  const { i18n } = useTranslation();
  const spanish = i18n.language.toLowerCase().startsWith("es");
  const formatter = new Intl.DateTimeFormat(spanish ? "es-MX" : "en-US", {
    timeZone: TIMEZONE_CONFIG.DEFAULT_TIMEZONE,
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const dateValue = (value: string | null | undefined, empty: string) => {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime())
      ? <time dateTime={date.toISOString()}>{formatter.format(date)}</time>
      : empty;
  };
  return <div className="mt-2 min-w-0 space-y-1 text-xs text-muted-foreground" data-testid="user-activity-dates">
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      <div><dt className="font-medium">{spanish ? "Registrado" : "Registered"}</dt>
        <dd>{dateValue(createdAt, spanish ? "Fecha no disponible" : "Date unavailable")}</dd></div>
      <div title={userActivityHint(spanish)}><dt className="font-medium">{spanish ? "Última actividad" : "Last activity"}</dt>
        <dd>{dateValue(lastActiveAt, spanish ? "Sin actividad registrada" : "No activity recorded")}</dd></div>
    </dl>
    <p>{TIMEZONE_CONFIG.DEFAULT_TIMEZONE}</p>
  </div>;
}
