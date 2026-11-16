import { differenceInCalendarDays, eachDayOfInterval, format, getISODay, parseISO, startOfMonth, startOfToday } from "date-fns";
import { historicalCatchupWarning } from "@shared/historicalQuotation";
import { es, enUS } from "date-fns/locale";
import { CalendarDays, Star, Ban, Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { dayInZone } from "@shared/cityTime";
import { isValidTimezone } from "@shared/timezone";
import { inferOriginCity, type SchedulingCity } from "@shared/inferOriginCity";
import type { DateRange } from "react-day-picker";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { checkCoverage, type CoverageResult } from "@/components/coverage/coverage-api";
import "./move-date-calendar.css";

interface MoveDatePreferencesProps {
  originAddress: string;
  originPlaceId?: string;
  originBranchId?: string;
  verifiedOriginCity?: { name: string; timezone: string } | null;
  availabilityStart: string;
  availabilityEnd: string;
  preferredDates: string[];
  blockedDates: string[];
  onAvailabilityStartChange: (value: string) => void;
  onAvailabilityEndChange: (value: string) => void;
  onPreferredDatesChange: (value: string[]) => void;
  onBlockedDatesChange: (value: string[]) => void;
  isSpanish: boolean;
  primaryColor: string;
  error?: string;
  onTimezoneChange?: (timezone: string | null) => void;
  allowPastDates?: boolean;
}

const toIsoDate = (date: Date) => format(date, "yyyy-MM-dd");

export function MoveDatePreferences({
  originAddress,
  originPlaceId,
  originBranchId,
  verifiedOriginCity,
  availabilityStart,
  availabilityEnd,
  preferredDates,
  blockedDates = [],
  onAvailabilityStartChange,
  onAvailabilityEndChange,
  onPreferredDatesChange,
  onBlockedDatesChange,
  isSpanish,
  primaryColor,
  error,
  onTimezoneChange,
  allowPastDates = false,
}: MoveDatePreferencesProps) {
  const [cities, setCities] = useState<SchedulingCity[] | null>(null);
  const [placeDetails, setPlaceDetails] = useState<{ key: string; components: Record<string, string> } | null>(null);
  const originKey = JSON.stringify([originAddress, originPlaceId, originBranchId]);
  const [coverage, setCoverage] = useState<{key:string;result:CoverageResult|null;failed:boolean}|null>(null);
  const [cityError, setCityError] = useState(false);
  const [cityAttempt, setCityAttempt] = useState(0);
  useEffect(()=>{
    if (!originAddress.trim()) { setCoverage(null); return; }
    let active=true;
    const timer=setTimeout(()=>{
      checkCoverage({fromAddress:originAddress,fromPlaceId:originPlaceId,fromBranchId:originBranchId})
        .then(result=>{if(active)setCoverage({key:originKey,result,failed:false});})
        .catch(()=>{if(active)setCoverage({key:originKey,result:null,failed:true});});
    },300);
    return()=>{active=false;clearTimeout(timer);};
  },[originKey,cityAttempt]);
  useEffect(() => {
    const controller = new AbortController();
    setCityError(false);
    fetch("/api/scheduling/cities", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("city_settings_unavailable");
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("invalid_city_settings");
      if (!controller.signal.aborted) setCities(rows);
    }).catch(() => { if (!controller.signal.aborted) setCityError(true); });
    return () => controller.abort();
  }, [cityAttempt]);
  useEffect(() => {
    if (!originPlaceId || !originAddress.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/places/details/${encodeURIComponent(originPlaceId)}`, { signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error("place_details_unavailable");
          const details = await response.json();
          if (!controller.signal.aborted && details.addressComponents) {
            setPlaceDetails({ key: originKey, components: details.addressComponents });
          }
        }).catch(() => { /* Formatted-address evidence may still resolve the city. */ });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [originKey, originPlaceId, originAddress, cityAttempt]);
  const selectedCity = cities && inferOriginCity(cities, originAddress,
    placeDetails?.key === originKey ? placeDetails.components : undefined);
  const currentCoverage=coverage?.key===originKey ? coverage : null;
  const geographicCity=currentCoverage?.result?.from;
  // Only retain legacy inference while rollout is explicitly off. An unresolved,
  // ambiguous or out-of-area origin cannot fall back to administrative city text.
  const originCity=currentCoverage?.result?.enabled
    ? geographicCity ? {name:geographicCity.cityName,timezone:geographicCity.timezone}:null
    : currentCoverage?.result?.enabled===false ? verifiedOriginCity || selectedCity:null;
  const timezone = originCity?.timezone && isValidTimezone(originCity.timezone) ? originCity.timezone : null;
  useEffect(() => { onTimezoneChange?.(timezone); }, [timezone, onTimezoneChange]);
  useEffect(() => { setCalendarOpen(false); setRangeError(false); }, [originKey, timezone]);
  // Date objects below are DayPicker calendar carriers, never stored instants.
  const cityToday = timezone ? parseISO(dayInZone(new Date(), timezone)) : null;
  // These are calendar days, not instants. Before pickup is known, allow
  // provisional selection without inventing an origin timezone or minimum day.
  const calendarToday = cityToday || startOfToday();
  const locale = isSpanish ? es : enUS;
  const statusDescriptionId = useId();
  const priorityDescriptionId = useId();
  const calendarTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreCalendarFocus = useRef(false);
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [rangeError, setRangeError] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() =>
    startOfMonth(availabilityStart ? parseISO(availabilityStart) : new Date("2000-01-01T12:00:00")));
  const selectedRange: DateRange | undefined = availabilityStart
    ? {
      from: parseISO(availabilityStart),
      to: availabilityEnd ? parseISO(availabilityEnd) : undefined,
    }
    : undefined;
  const availableDays = availabilityStart && availabilityEnd
    ? eachDayOfInterval({ start: parseISO(availabilityStart), end: parseISO(availabilityEnd) }).map(toIsoDate)
    : [];
  const hasCompleteRange = Boolean(availabilityStart && availabilityEnd);
  const pendingRange = Boolean(availabilityStart && !availabilityEnd);
  const guidance = rangeError
    ? (isSpanish
      ? "Ese rango supera 14 días. Elige una fecha que quede a no más de 13 días del inicio."
      : "That range is longer than 14 days. Choose a date no more than 13 days from the start.")
    : pendingRange
      ? (isSpanish
        ? "Ahora toca otro día para completar tu rango — máximo 14 días."
        : "Now choose another day to complete your range — up to 14 days.")
      : hasCompleteRange
        ? (isSpanish
          ? "Tus fechas están listas. Confirma tu selección o toca otro día para empezar de nuevo."
          : "Your dates are ready. Confirm your selection or choose another day to start again.")
        : (isSpanish
          ? "Primero elige el día de inicio de tu rango — máximo 14 días."
          : "First choose the start date of your range — up to 14 days.");

  const formatFullDate = (value: string) => format(
    parseISO(value),
    isSpanish ? "d 'de' MMMM 'de' yyyy" : "MMMM d, yyyy",
    { locale },
  );
  const formatActionDate = (value: string) => format(
    parseISO(value),
    isSpanish ? "d 'de' MMMM" : "MMMM d",
    { locale },
  );

  const getConfirmLabel = () => {
    if (!availabilityStart || !availabilityEnd) return isSpanish ? "Confirmar" : "Confirm";
    const start = parseISO(availabilityStart);
    const end = parseISO(availabilityEnd);
    if (availabilityStart === availabilityEnd) {
      return isSpanish
        ? `Confirmar el ${formatActionDate(availabilityStart)}`
        : `Confirm ${formatActionDate(availabilityStart)}`;
    }
    if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
      return isSpanish
        ? `Confirmar del ${format(start, "d", { locale })} al ${formatActionDate(availabilityEnd)}`
        : `Confirm ${formatActionDate(availabilityStart)}–${format(end, "d", { locale })}`;
    }
    if (start.getFullYear() === end.getFullYear()) {
      return isSpanish
        ? `Confirmar del ${formatActionDate(availabilityStart)} al ${formatActionDate(availabilityEnd)}`
        : `Confirm ${formatActionDate(availabilityStart)} – ${formatActionDate(availabilityEnd)}`;
    }
    return isSpanish
      ? `Confirmar del ${formatFullDate(availabilityStart)} al ${formatFullDate(availabilityEnd)}`
      : `Confirm ${formatFullDate(availabilityStart)} – ${formatFullDate(availabilityEnd)}`;
  };

  const handleCalendarDayClick = (clickedDate: Date) => {
    const clicked = toIsoDate(clickedDate);
    setRangeError(false);

    if (!availabilityStart) {
      onAvailabilityStartChange(clicked);
      onAvailabilityEndChange("");
      onPreferredDatesChange([]);
      onBlockedDatesChange([]);
      setCalendarMonth(startOfMonth(clickedDate));
      return;
    }

    if (hasCompleteRange) {
      if (availabilityStart === availabilityEnd && clicked === availabilityStart) {
        onAvailabilityStartChange("");
        onAvailabilityEndChange("");
        onPreferredDatesChange([]);
        onBlockedDatesChange([]);
        return;
      }
      onAvailabilityStartChange(clicked);
      onAvailabilityEndChange("");
      onPreferredDatesChange([]);
      onBlockedDatesChange([]);
      setCalendarMonth(startOfMonth(clickedDate));
      return;
    }

    if (clicked === availabilityStart) {
      onAvailabilityEndChange(availabilityStart);
      updateRange(availabilityStart, availabilityStart);
      return;
    }

    const clickedDiff = differenceInCalendarDays(clickedDate, parseISO(availabilityStart));
    if (Math.abs(clickedDiff) > 13) {
      setRangeError(true);
      return;
    }

    const start = clickedDiff < 0 ? clicked : availabilityStart;
    const end = clickedDiff < 0 ? availabilityStart : clicked;
    onAvailabilityStartChange(start);
    onAvailabilityEndChange(end);
    updateRange(start, end);
  };

  const updateRange = (start: string, end: string) => {
    const nextBlocked = blockedDates.filter((date) => (!start || date >= start) && (!end || date <= end));
    const nextPreferred = preferredDates.filter((date) =>
      (!start || date >= start)
      && (!end || date <= end)
      && !nextBlocked.includes(date)
    );
    onBlockedDatesChange(nextBlocked);
    onPreferredDatesChange(nextPreferred);
  };

  const setDateStatus = (date: string, status: "available" | "preferred" | "unavailable") => {
    if (status === "unavailable" && !blockedDates.includes(date)
      && availableDays.length - blockedDates.length <= 1) return;
    onBlockedDatesChange(status === "unavailable"
      ? [...blockedDates.filter((value) => value !== date), date]
      : blockedDates.filter((value) => value !== date));
    onPreferredDatesChange(status === "preferred"
      ? preferredDates.includes(date) ? preferredDates : [...preferredDates, date]
      : preferredDates.filter((value) => value !== date));
  };

  return (
    <div className="space-y-4 rounded-xl border bg-slate-50/70 p-3 sm:p-4">
      <div>
        <div className="flex items-center gap-2 font-semibold">
          <CalendarDays className="h-4 w-4" style={{ color: primaryColor }} />
          {isSpanish ? "Disponibilidad para la mudanza" : "Moving availability"}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {isSpanish
            ? "Selecciona hasta 14 días. Después, indica tus preferencias o los días que no te funcionan."
            : "Choose up to 14 days. Then mark your preferences or any dates that don't work."}
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{timezone ? `${originCity?.name} · ${timezone}. ` : ""}{isSpanish ? "Días de disponibilidad en origen; no son citas ni fechas de entrega. La recolección se acuerda después en hora local del origen." : "Origin availability days, not appointments or delivery dates. Pickup is agreed later in the origin's local time."}</p>
        {currentCoverage?.failed && <p role="status" className="text-xs text-amber-900">{isSpanish?"No pudimos verificar el área del origen. Revisa la dirección o reintenta.":"We couldn't verify the origin service area. Check the address or retry."} <button type="button" className="underline" onClick={()=>setCityAttempt(n=>n+1)}>{isSpanish?"Reintentar":"Retry"}</button></p>}
        {cityError && <p role="alert" className="text-sm text-destructive">{isSpanish ? "No se pudieron cargar las ciudades." : "Could not load city settings."} <button type="button" className="underline" onClick={() => setCityAttempt(value => value + 1)}>{isSpanish ? "Reintentar" : "Retry"}</button></p>}
        {!timezone && <p role="status" data-testid="date-selection-provisional" className="text-xs text-amber-900">{isSpanish
          ? "Puedes elegir las fechas antes de las direcciones. Para continuar, completa origen, destino y fechas; validaremos los días con la zona horaria del origen sin cambiar tu selección."
          : "You can choose dates before the addresses. To continue, complete pickup, destination and dates; we will validate the days in the pickup time zone without changing your selection."}</p>}
      {allowPastDates && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{historicalCatchupWarning[isSpanish ? "es" : "en"]}</p>}
        <div className="text-sm font-medium">
          {isSpanish ? "Fecha o rango disponible" : "Available date or range"}
        </div>
        <Popover open={calendarOpen} onOpenChange={(open) => {
          setCalendarOpen(open);
          if (open) {
            setRangeError(false);
            setCalendarMonth(startOfMonth(availabilityStart ? parseISO(availabilityStart) : calendarToday));
          }
        }}>
          <PopoverTrigger asChild>
            <Button
              ref={calendarTriggerRef}
              type="button"
              variant="outline"
              className={cn(
                "h-12 w-full justify-start bg-white px-4 text-left font-normal",
                !availabilityStart && "text-muted-foreground",
              )}
              data-testid="button-move-availability-calendar"
            >
              <CalendarDays className="mr-2 h-4 w-4" />
              {!availabilityStart
                ? (isSpanish ? "Selecciona una fecha o un rango" : "Select a date or range")
                : availabilityEnd && availabilityEnd !== availabilityStart
                  ? `${format(parseISO(availabilityStart), "d MMM", { locale })} – ${format(parseISO(availabilityEnd), "d MMM yyyy", { locale })}`
                  : format(parseISO(availabilityStart), isSpanish ? "d 'de' MMMM 'de' yyyy" : "MMMM d, yyyy", { locale })}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            onEscapeKeyDown={() => { restoreCalendarFocus.current = true; }}
            onCloseAutoFocus={(event) => {
              if (restoreCalendarFocus.current) {
                event.preventDefault();
                calendarTriggerRef.current?.focus();
                restoreCalendarFocus.current = false;
              }
            }}
            className="w-[min(44rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border-slate-200 bg-white p-0 shadow-2xl shadow-slate-900/10"
            align="start"
            collisionPadding={12}
            style={{
              maxHeight: "min(44rem, var(--radix-popover-content-available-height))",
              "--move-date-brand": primaryColor,
              "--move-date-range": `${primaryColor}18`,
            } as Record<string, string>}
          >
            <div
              className="overflow-hidden px-3 py-3 sm:px-5 sm:py-4"
            >
              <div className="move-date-range-summary" aria-label={isSpanish ? "Resumen del rango" : "Date range summary"}>
                <div className="move-date-summary-item" data-testid="move-date-from">
                  <span className="move-date-summary-label">{isSpanish ? "Desde" : "From"}</span>
                  <span className={cn("move-date-summary-value", !availabilityStart && "is-empty")}>
                    {availabilityStart
                      ? formatFullDate(availabilityStart)
                      : (isSpanish ? "Elige el día de inicio" : "Choose a start date")}
                  </span>
                </div>
                <div className={cn("move-date-summary-item", pendingRange && "is-pending")} data-testid="move-date-to">
                  <span className="move-date-summary-label">{isSpanish ? "Hasta" : "To"}</span>
                  <span className={cn("move-date-summary-value", !availabilityEnd && "is-empty")}>
                    {availabilityEnd
                      ? formatFullDate(availabilityEnd)
                      : pendingRange
                        ? (isSpanish ? "Pendiente: elige el día final" : "Pending: choose an end date")
                        : (isSpanish ? "Elige el día final" : "Choose an end date")}
                  </span>
                </div>
              </div>
              <p
                className={cn("move-date-guidance", rangeError && "is-error")}
                data-testid="move-date-guidance"
                aria-live="polite"
                aria-atomic="true"
              >
                {guidance}
              </p>
              <Calendar
                mode="range"
                numberOfMonths={2}
                month={calendarMonth}
                onMonthChange={setCalendarMonth}
                showOutsideDays={false}
                fixedWeeks
                selected={selectedRange}
                onSelect={(_range, clickedDate) => handleCalendarDayClick(clickedDate)}
                today={calendarToday}
                disabled={!allowPastDates && cityToday ? { before: cityToday } : undefined}
                locale={locale}
                initialFocus
                className="move-booking-calendar"
                classNames={{
                   months: "relative grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8",
                   month: "min-w-0 gap-3",
                  nav: "pointer-events-none absolute inset-x-0 top-0 z-10 flex w-full items-center justify-between",
                  button_previous: "pointer-events-auto h-10 w-10 rounded-full border-0 bg-transparent p-0 text-slate-500 shadow-none transition-colors hover:bg-slate-100 hover:text-slate-950 disabled:opacity-20",
                  button_next: "pointer-events-auto h-10 w-10 rounded-full border-0 bg-transparent p-0 text-slate-500 shadow-none transition-colors hover:bg-slate-100 hover:text-slate-950 disabled:opacity-20",
                  month_caption: "flex h-10 items-center justify-center px-12",
                  caption_label: "text-base font-semibold capitalize tracking-tight text-slate-900",
                  weekdays: "mb-1 flex",
                  weekday: "flex-1 text-center text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-slate-400",
                  week: "mt-2 flex w-full",
                  day: "group/day relative aspect-square h-full w-full select-none p-0 text-center",
                  day_button:
                    "h-[--cell-size] w-[--cell-size] min-w-0 rounded-xl text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 data-[selected-single=true]:!bg-[var(--move-date-brand)] data-[selected-single=true]:!text-white data-[range-start=true]:!bg-[var(--move-date-brand)] data-[range-start=true]:!text-white data-[range-end=true]:!bg-[var(--move-date-brand)] data-[range-end=true]:!text-white data-[range-middle=true]:!bg-[var(--move-date-range)] data-[range-middle=true]:!text-slate-900",
                  range_start: "rounded-l-xl bg-[var(--move-date-range)]",
                  range_end: "rounded-r-xl bg-[var(--move-date-range)]",
                  range_middle: "rounded-none bg-[var(--move-date-range)]",
                  today: "rounded-xl bg-slate-100 font-semibold text-slate-950",
                  outside: "text-slate-300",
                  disabled: "text-slate-300 opacity-60",
                }}
              />
            </div>
            {availabilityStart && (
              <div className="border-t border-slate-100 bg-slate-50/60 p-3 sm:px-5">
                <div className="move-date-actions">
                  {hasCompleteRange ? (
                    <Button
                      type="button"
                      className="move-date-action-button w-full text-white shadow-sm hover:text-white"
                      style={{ backgroundColor: primaryColor, color: "#ffffff" }}
                      data-testid="button-move-date-confirm"
                      onClick={() => setCalendarOpen(false)}
                    >
                      {getConfirmLabel()}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      className="move-date-action-button w-full border-slate-300 bg-white"
                      data-testid="button-move-date-single"
                      onClick={() => {
                        onAvailabilityEndChange(availabilityStart);
                        onPreferredDatesChange([availabilityStart]);
                        onBlockedDatesChange([]);
                        setCalendarOpen(false);
                      }}
                    >
                      {isSpanish
                        ? `Usar solo el ${formatActionDate(availabilityStart)}`
                        : `Use only ${formatActionDate(availabilityStart)}`}
                    </Button>
                  )}
                </div>
              </div>
            )}
            <p className="border-t border-slate-100 bg-slate-50/50 px-5 py-3 text-center text-xs leading-relaxed text-slate-500">
              {isSpanish
                ? "Selecciona un día o marca el inicio y fin de una ventana de hasta 14 días."
                : "Choose one day or select the start and end of a window of up to 14 days."}
            </p>
          </PopoverContent>
        </Popover>
      </div>

      {availableDays.length > 1 && (
        <div className="space-y-1.5 rounded-xl border bg-white p-2" data-testid="move-date-status-list">
          <div className="move-date-status-intro">
            <h3 className="text-sm font-semibold leading-snug text-slate-800">
              {isSpanish
                ? "Personaliza las fechas de tu rango (opcional)"
                : "Customize dates in your window (optional)"}
            </h3>
            <p id={statusDescriptionId} className="mt-1 text-xs leading-relaxed text-slate-600">
              {isSpanish
                ? "Toca una fecha para abrir las opciones: Preferido, Disponible o No disponible."
                : "Tap a date to open the choices: Preferred, Available, or Unavailable."}
            </p>
            <div className="move-date-status-legend" aria-label={isSpanish ? "Leyenda de estados" : "Status legend"}>
              <span className="move-date-legend-item">
                <Star className="move-date-legend-icon is-preferred" style={{ backgroundColor: primaryColor }} aria-hidden="true" />
                {isSpanish ? "Preferido" : "Preferred"}
              </span>
              <span className="move-date-legend-item">
                <Check className="move-date-legend-icon is-available" aria-hidden="true" />
                {isSpanish ? "Disponible" : "Available"}
              </span>
              <span className="move-date-legend-item">
                <Ban className="move-date-legend-icon is-unavailable" aria-hidden="true" />
                {isSpanish ? "No disponible" : "Unavailable"}
              </span>
            </div>
          </div>
          <div className="move-date-status-weekdays grid grid-cols-7 text-center text-[11px] font-bold uppercase text-slate-500" aria-hidden="true">
            {(isSpanish ? ["L", "M", "X", "J", "V", "S", "D"] : ["M", "T", "W", "T", "F", "S", "S"]).map((day, index) => (
              <span key={`${day}-${index}`} className="py-1">{day}</span>
            ))}
          </div>
          <div className="move-date-status-grid grid grid-cols-7 gap-1" aria-describedby={`${statusDescriptionId} ${priorityDescriptionId}`}>
            {Array.from({ length: getISODay(parseISO(availableDays[0])) - 1 }, (_, index) => (
              <span key={`blank-${index}`} aria-hidden="true" />
            ))}
            {availableDays.map((date) => {
              const blocked = blockedDates.includes(date);
              const rank = preferredDates.indexOf(date);
              const status = blocked ? "unavailable" : rank >= 0 ? "preferred" : "available";
              const cannotBlock = !blocked && availableDays.length - blockedDates.length <= 1;
              const label = format(parseISO(date), isSpanish ? "EEEE d 'de' MMMM" : "EEEE, MMMM d", { locale });
              return (
                <Popover key={date} open={activeDate === date}
                  onOpenChange={(open) => setActiveDate(open ? date : null)}>
                  <PopoverTrigger asChild>
                    <button type="button"
                      data-status={status}
                      data-testid={`date-row-${date}`}
                      aria-label={`${label}: ${status === "preferred" ? `${isSpanish ? "preferencia" : "preference"} ${rank + 1}` : status === "unavailable" ? (isSpanish ? "no disponible" : "unavailable") : (isSpanish ? "disponible" : "available")}`}
                      className={cn("move-date-status-trigger relative flex aspect-square min-h-10 min-w-0 items-center justify-center rounded-lg border text-xs font-semibold transition-colors sm:text-sm",
                        status === "available" && "border-emerald-200 bg-white text-slate-700 hover:bg-emerald-50",
                        status === "unavailable" && "border-red-300 bg-red-50 text-red-800",
                        status === "preferred" && "border-transparent text-white shadow-sm")}
                      style={status === "preferred" ? { backgroundColor: primaryColor, color: "#fff" } : undefined}>
                      <span className="move-date-status-day">{format(parseISO(date), "d")}</span>
                      <span className={cn("move-date-status-mark", `is-${status}`)} aria-hidden="true">
                        {status === "available" ? <Check /> : status === "preferred" ? <Star /> : <Ban />}
                      </span>
                      {rank >= 0 && <span
                        className="move-date-priority-badge absolute right-0.5 top-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-white text-[9px] font-extrabold leading-none shadow-sm ring-1 ring-slate-300 sm:h-4 sm:w-4 sm:text-[10px]"
                        style={{ color: primaryColor }}
                        aria-label={`${isSpanish ? "Prioridad" : "Priority"} ${rank + 1}`}
                        title={`${isSpanish ? "Prioridad" : "Priority"} ${rank + 1}`}>
                        {rank + 1}
                      </span>}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="move-date-status-popover w-48 rounded-xl p-1.5 shadow-xl" align="center" sideOffset={5}>
                    <div className="mb-1 px-2 py-1 text-xs font-semibold capitalize text-slate-700">{label}</div>
                    {([
                      { value: "preferred", text: isSpanish ? "Preferido" : "Preferred", Icon: Star, style: "text-purple-800 hover:bg-purple-50" },
                      { value: "available", text: isSpanish ? "Disponible" : "Available", Icon: Check, style: "text-emerald-700 hover:bg-emerald-50" },
                      { value: "unavailable", text: isSpanish ? "No disponible" : "Unavailable", Icon: Ban, style: "text-red-700 hover:bg-red-50" },
                    ] as const).map(({ value, text, Icon, style }) => (
                      <button key={value} type="button"
                        aria-pressed={status === value}
                        disabled={value === "unavailable" && cannotBlock}
                        onClick={() => {
                          setDateStatus(date, value);
                          setActiveDate(null);
                        }}
                        className={cn("flex h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40", style,
                          status === value && "bg-slate-100")}>
                        <span className={cn("flex h-7 w-7 items-center justify-center rounded-full",
                          value === "preferred" && "bg-purple-100",
                          value === "available" && "bg-emerald-100",
                          value === "unavailable" && "bg-red-100")}>
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="flex-1">{text}</span>
                        {status === value && <Check className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    ))}
                    {cannotBlock && <p className="px-2 pb-1 pt-2 text-[10px] leading-tight text-muted-foreground">
                      {isSpanish ? "Al menos un día debe quedar disponible." : "At least one date must remain available."}
                    </p>}
                  </PopoverContent>
                </Popover>
              );
            })}
          </div>
          <p id={priorityDescriptionId} className="move-date-priority-caption">
            {isSpanish
              ? "Las insignias 1, 2… indican prioridad: el primer preferido es tu primera opción."
              : "Badges 1, 2… show priority: the first date marked Preferred is your first choice."}
          </p>
          <div className="move-date-status-counts flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span><strong className="text-slate-700">{preferredDates.length}</strong> {isSpanish ? "preferidos" : "preferred"}</span>
            <span><strong className="text-red-700">{blockedDates.length}</strong> {isSpanish ? "no disponibles" : "unavailable"}</span>
          </div>
        </div>
      )}

      {error && <p className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}