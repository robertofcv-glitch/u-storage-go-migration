import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { AlertTriangle, ArrowDownRight, Briefcase, History, Paperclip, RefreshCw, Settings2 } from "lucide-react";
import type { OpportunityTimeline as OpportunityTimelineData, TimelineEvent } from "@shared/opportunityTimeline";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface OpportunityTimelineProps {
  quoteId: string;
  lang: "es" | "en";
  active: boolean;
  compact?: boolean;
}

type DossierTimelineEvent = TimelineEvent & { dossierItem?: { source: string; sourceId: string } };
type DossierTimelineData = Omit<OpportunityTimelineData, "events"> & { events: DossierTimelineEvent[] };
const dossierContentHref = (quoteId: string, item: DossierTimelineEvent["dossierItem"]) => item
  ? `/api/admin/quotes/${encodeURIComponent(quoteId)}/dossier/${encodeURIComponent(item.source)}/${encodeURIComponent(item.sourceId)}/content`
  : null;

const sourceLabels: Record<string, { es: string; en: string }> = {
  activity: { es: "actividad", en: "activity" },
  history: { es: "historial de estados", en: "status history" },
  audit: { es: "auditoría", en: "audit" },
  platform: { es: "plataforma", en: "platform" },
  service: { es: "servicio", en: "service" },
  actors: { es: "identidades de usuario", en: "user identities" },
};

const categoryPresentation = {
  commercial: {
    es: "Comercial",
    en: "Commercial",
    className: "border-[#d7b4a2] bg-[#f7e8dd] text-[#75452d]",
  },
  legacy: {
    es: "Histórico",
    en: "Legacy",
    className: "border-[#d8c99e] bg-[#f5efd9] text-[#70602e]",
  },
  operational: {
    es: "Operativo",
    en: "Operational",
    className: "border-[#bdd1c6] bg-[#e7f0eb] text-[#3f6653]",
  },
  activity: {
    es: "Actividad",
    en: "Activity",
    className: "border-[#c8bfd0] bg-[#eee9f1] text-[#594b64]",
  },
} satisfies Record<TimelineEvent["category"], { es: string; en: string; className: string }>;

const actorKindLabels: Record<TimelineEvent["actor"]["kind"], { es: string; en: string }> = {
  staff: { es: "Equipo", en: "Staff" },
  customer: { es: "Cliente", en: "Customer" },
  partner: { es: "Mover", en: "Mover" },
  system: { es: "Sistema", en: "System" },
  user: { es: "Usuario", en: "User" },
  unknown: { es: "Desconocido", en: "Unknown" },
};

function eventTimestamp(value: string, lang: "es" | "en") {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return lang === "es" ? "Fecha no disponible" : "Date unavailable";
  return format(date, "PP · p", { locale: lang === "es" ? es : enUS });
}

function actorLabel(event: TimelineEvent, lang: "es" | "en") {
  const { actor } = event;
  if (actor.name?.trim()) return actor.name;
  if (actor.kind === "system") return lang === "es" ? "Sistema" : "System";
  if (actor.availability === "unavailable") {
    return lang === "es" ? "Usuario eliminado o no disponible" : "Deleted or unavailable user";
  }
  if (actor.availability === "unknown") {
    return lang === "es" ? "Actor desconocido" : "Unknown actor";
  }
  return lang === "es" ? "Nombre no registrado" : "Name not recorded";
}

function TimelineSkeleton({ lang }: { lang: "es" | "en" }) {
  return (
    <div aria-label={lang === "es" ? "Cargando actividad" : "Loading activity"} className="space-y-5 py-2">
      {[0, 1, 2].map((item) => (
        <div key={item} className="flex gap-3">
          <div className="mt-1 h-8 w-8 shrink-0 animate-pulse rounded-full bg-[#e9e1e8]" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-2/5 animate-pulse rounded bg-[#e9e1e8]" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-[#f0eaef]" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-[#f0eaef]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function validateTimeline(value: unknown): value is DossierTimelineData {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<DossierTimelineData>;
  return Array.isArray(candidate.events) && !!candidate.sources && typeof candidate.sources === "object";
}

export function OpportunityTimeline({ quoteId, lang, active, compact }: OpportunityTimelineProps) {
  const queryClient = useQueryClient();
  const timelineKey = [`/api/admin/quotes/${quoteId}/timeline`];
  const queryKeyRef = useRef(timelineKey);
  queryKeyRef.current = timelineKey;
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const timelineQuery = useQuery<DossierTimelineData>({
    queryKey: timelineKey,
    enabled: !!quoteId && active,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchInterval: active ? 45_000 : false,
    refetchIntervalInBackground: false,
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/timeline`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error(lang === "es" ? "La respuesta del historial no es válida." : "The timeline response is invalid.");
      }
      if (!response.ok) {
        const message =
          body && typeof body === "object" && "message" in body && typeof body.message === "string"
            ? body.message
            : lang === "es"
              ? "No se pudo cargar la actividad."
              : "Could not load activity.";
        throw new Error(message);
      }
      if (!validateTimeline(body)) {
        throw new Error(lang === "es" ? "La respuesta del historial no es válida." : "The timeline response is invalid.");
      }
      return body;
    },
  });
  useEffect(() => {
    if (!active) return;
    const base = `/api/admin/quotes/${quoteId}`;
    const shouldRefreshForKey = (queryKey: readonly unknown[]) => {
      const path = queryKey[0];
      if (typeof path !== "string" || path === queryKeyRef.current[0]) return false;
      if (path === base || path === `${base}/commercial`) return true;
      return new RegExp(`^${base}/(final-offer|final-offers|review|history|activity-log|manual-activities)(/|$|\\?)`).test(path);
    };

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "invalidate") return;
      if (!shouldRefreshForKey(event.query.queryKey)) return;
      if (refreshTimer.current) return;
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        void queryClient.refetchQueries({
          queryKey: queryKeyRef.current,
          exact: true,
          type: "active",
        });
      }, 80);
    });
    return () => {
      unsubscribe();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    };
  }, [active, queryClient, quoteId]);

  const data = timelineQuery.data;
  const unavailableSources = data
    ? Object.entries(data.sources).filter(([, state]) => state === "unavailable").map(([source]) => source)
    : [];
  const sortedEvents = data?.events
    ? [...data.events].sort((a, b) => {
        const timeDifference = new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime();
        return Number.isNaN(timeDifference) || timeDifference === 0 ? 0 : timeDifference;
      })
    : [];
  if (compact) return <section className="space-y-2" aria-label={lang === "es" ? "Actividad reciente" : "Recent activity"}>
    <h3 className="text-sm font-semibold">{lang === "es" ? "Actividad reciente" : "Recent activity"}</h3>
    {timelineQuery.isError || unavailableSources.length > 0 ? <p className="text-sm text-muted-foreground">{lang === "es" ? "Parte del historial no está disponible." : "Some history is unavailable."}</p> : null}
    {timelineQuery.isLoading ? <p className="text-sm text-muted-foreground">{lang === "es" ? "Cargando…" : "Loading…"}</p> :
       sortedEvents.length ? <ul className="space-y-1 text-sm">{sortedEvents.slice(0, 4).map(item => <li key={item.id}>
         {item.title[lang]} <span className="text-xs text-muted-foreground">· {actorLabel(item, lang)} · {eventTimestamp(item.occurredAt, lang)}</span>
         {item.dossierItem && <a className="ml-2 inline-flex min-h-8 items-center gap-1 rounded px-2 text-xs font-medium text-[#55435c] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]" href={dossierContentHref(quoteId, item.dossierItem) || undefined} target="_blank" rel="noreferrer"><Paperclip className="h-3.5 w-3.5" />{lang === "es" ? "Abrir archivo vinculado" : "Open linked file"}</a>}
       </li>)}</ul> : !timelineQuery.isError && <p className="text-sm text-muted-foreground">{lang === "es" ? "Sin actividad registrada." : "No activity recorded."}</p>}
  </section>;

  const copy = lang === "es"
    ? {
        title: "Actividad e historial",
        description: "Una línea de tiempo unificada de cambios comerciales, eventos históricos y actividad operativa.",
        emptyTitle: "Todavía no hay actividad",
        emptyDescription: "Los cambios de esta oportunidad aparecerán aquí.",
        errorTitle: "No se pudo cargar la actividad",
        retry: "Reintentar",
        refresh: "Actualizar",
        retrying: "Reintentando",
        partialTitle: "Historial parcial",
        partialDescription: "No se pudo consultar: ",
        refreshing: "Actualizando actividad",
        noDetails: "Sin detalles adicionales",
      }
    : {
        title: "Activity & history",
        description: "One timeline for commercial changes, legacy records, and operational activity.",
        emptyTitle: "No activity yet",
        emptyDescription: "Changes to this opportunity will appear here.",
        errorTitle: "Activity could not be loaded",
        retry: "Try again",
        refresh: "Refresh",
        retrying: "Retrying",
        partialTitle: "Partial history",
        partialDescription: "Could not retrieve: ",
        refreshing: "Refreshing activity",
        noDetails: "No additional details",
      };

  return (
    <Card className="min-w-0 border-[#4e2069]/15 bg-[#fffdfa] shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
              <History className="h-5 w-5 shrink-0 text-[#714e79]" />
              {copy.title}
            </CardTitle>
            <CardDescription className="mt-1 max-w-2xl leading-relaxed">{copy.description}</CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 border-[#d8cbd9] bg-[#fffdfa] text-[#503b56] hover:bg-[#f4eef4]"
            onClick={() => void timelineQuery.refetch()}
            disabled={timelineQuery.isFetching}
            aria-label={copy.refresh}
          >
            <RefreshCw className={`h-4 w-4 sm:mr-2 ${timelineQuery.isFetching ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">{timelineQuery.isFetching ? copy.retrying : copy.refresh}</span>
          </Button>
        </div>
        {timelineQuery.isFetching && data && (
          <div aria-live="polite" className="mt-3 flex items-center gap-2 text-xs font-medium text-[#76647a]">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            {copy.refreshing}
          </div>
        )}
      </CardHeader>
      <CardContent>
        {timelineQuery.isLoading ? (
          <TimelineSkeleton lang={lang} />
        ) : timelineQuery.isError && !data ? (
          <div role="alert" className="rounded-xl border border-[#e7c5bd] bg-[#fbefeb] p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#a24e3f]" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-[#713b33]">{copy.errorTitle}</p>
                <p className="mt-1 break-words text-sm text-[#80594f]">
                  {timelineQuery.error instanceof Error ? timelineQuery.error.message : copy.errorTitle}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3 border-[#c9968c] bg-transparent text-[#713b33] hover:bg-[#f5dfd9]"
                  onClick={() => void timelineQuery.refetch()}
                  disabled={timelineQuery.isFetching}
                >
                  <RefreshCw className={`mr-2 h-4 w-4 ${timelineQuery.isFetching ? "animate-spin" : ""}`} />
                  {copy.retry}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {timelineQuery.isError && data && (
              <div role="status" className="mb-4 flex items-start gap-2 rounded-lg border border-[#e7c5bd] bg-[#fbefeb] px-3 py-2 text-sm text-[#713b33]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{timelineQuery.error instanceof Error ? timelineQuery.error.message : copy.errorTitle}</span>
              </div>
            )}
            {unavailableSources.length > 0 && (
              <div role="status" className="mb-4 rounded-lg border border-[#e1d4ac] bg-[#faf5e5] px-3 py-2.5 text-sm text-[#65572f]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{copy.partialTitle}</p>
                    <p className="mt-0.5">
                      {copy.partialDescription}
                      {unavailableSources.map((source) => sourceLabels[source]?.[lang] ?? source).join(", ")}.
                    </p>
                  </div>
                  <Button
                    type="button"
                    aria-label={copy.retry}
                    variant="ghost"
                    size="sm"
                    className="-mr-2 -mt-1 shrink-0 text-[#65572f] hover:bg-[#f1e8ca]"
                    onClick={() => void timelineQuery.refetch()}
                    disabled={timelineQuery.isFetching}
                  >
                    <RefreshCw className={`h-4 w-4 sm:mr-1.5 ${timelineQuery.isFetching ? "animate-spin" : ""}`} />
                    <span className="hidden sm:inline">{copy.retry}</span>
                  </Button>
                </div>
              </div>
            )}
            {sortedEvents.length === 0 ? (
              <div className="flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-[#d9ced9] bg-[#faf7f8] px-5 py-8 text-center">
                <div className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-[#eee7ef] text-[#745c7b]">
                  <ArrowDownRight className="h-5 w-5" />
                </div>
                <p className="font-semibold text-[#443747]">{copy.emptyTitle}</p>
                <p className="mt-1 max-w-sm text-sm text-[#776a79]">{copy.emptyDescription}</p>
              </div>
            ) : (
              <ol className="max-h-[520px] space-y-0 overflow-y-auto overscroll-contain pr-1">
                {sortedEvents.map((event, index) => {
                  const category = categoryPresentation[event.category];
                  const actorKind = actorKindLabels[event.actor.kind];
                  const Icon = event.category === "commercial"
                    ? Briefcase
                    : event.category === "operational"
                      ? Settings2
                      : History;
                  return (
                    <li key={event.id} className="relative pl-10 sm:pl-12" data-testid={`timeline-event-${event.id}`}>
                      {index < sortedEvents.length - 1 && (
                        <span aria-hidden="true" className="absolute bottom-0 left-[15px] top-8 w-px bg-[#e4dce4] sm:left-[17px]" />
                      )}
                      <span className="absolute left-0 top-1 grid h-8 w-8 place-items-center rounded-full border border-[#d9ced9] bg-[#fbf8fb] text-[#725d78] sm:h-9 sm:w-9">
                        <Icon className="h-4 w-4" />
                      </span>
                      <article className={`pb-5 ${index === sortedEvents.length - 1 ? "pb-1" : ""}`}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="min-w-0 break-words text-sm font-semibold leading-snug text-[#342b36] sm:text-[15px]">
                            {event.title[lang]}
                          </h3>
                          <Badge variant="outline" className={`rounded-full px-2 py-0 text-[10px] font-semibold ${category.className}`}>
                            {category[lang]}
                          </Badge>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#706672]">
                          <span className="min-w-0 break-words font-medium text-[#514855]">{actorLabel(event, lang)}</span>
                          <span aria-hidden="true" className="text-[#b1a8b3]">·</span>
                          <span>{actorKind[lang]}</span>
                          <span aria-hidden="true" className="text-[#b1a8b3]">·</span>
                          <time dateTime={event.occurredAt}>{eventTimestamp(event.occurredAt, lang)}</time>
                        </div>
                        {event.details.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-sm leading-relaxed text-[#615963]">
                            {event.details.map((detail, detailIndex) => (
                              <li key={`${event.id}-detail-${detailIndex}`} className="break-words">{detail[lang]}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-sm text-[#8a808c]">{copy.noDetails}</p>
                        )}
                        {event.dossierItem && <a
                          className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-md border border-[#d9ced9] px-3 text-sm font-medium text-[#55435c] hover:bg-[#f7f1f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#714e79]"
                          href={dossierContentHref(quoteId, event.dossierItem) || undefined}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Paperclip className="h-4 w-4" />
                          {lang === "es" ? "Abrir archivo vinculado" : "Open linked file"}
                        </a>}
                      </article>
                    </li>
                  );
                })}
              </ol>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default OpportunityTimeline;
