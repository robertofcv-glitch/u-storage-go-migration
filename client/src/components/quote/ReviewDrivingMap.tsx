import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, RefreshCw, Route, Warehouse } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadGoogleMaps, googleMapsErrorMessage, onGoogleMapsFailure, resetGoogleMapsLoader } from "@/components/coverage/google-maps-loader";
import { savedRouteIdentity, type ReviewDrivingRoute, type RoutePoint, type SavedRouteEndpoints } from "@shared/reviewDrivingRoute";

type Lang = "es" | "en";
type Props = {
  quoteId: string;
  lang: Lang;
  fromAddress: string;
  toAddress: string;
  endpoints?: SavedRouteEndpoints;
  originWarehouse?: string | null;
  destinationWarehouse?: string | null;
  expectedFromAddress?: string;
  expectedToAddress?: string;
  expectedOriginBranchId?: string | null;
  expectedDestinationBranchId?: string | null;
  expectedOriginPlaceId?: string | null;
  expectedDestinationPlaceId?: string | null;
  savedReviewReady?: boolean;
};
type RouteFailure = Error & { code?: string; status?: number };

const tx = (lang: Lang, es: string, en: string) => lang === "es" ? es : en;

async function requestSavedRoute(quoteId: string, identity: string): Promise<ReviewDrivingRoute> {
  const response = await fetch(`/api/admin/quotes/${encodeURIComponent(quoteId)}/review-route`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const code = typeof body?.code === "string" ? body.code : undefined;
    throw Object.assign(new Error(body?.message || body?.error || `Request failed (${response.status})`), {
      status: response.status, code,
    }) as RouteFailure;
  }
  if (!body || body.quoteId !== quoteId || body.endpointIdentity !== identity) {
    throw Object.assign(new Error("Saved route response did not match the current quote endpoints."), { code: "STALE_ROUTE_RESPONSE" }) as RouteFailure;
  }
  return body as ReviewDrivingRoute;
}

function durationLabel(minutes: number, lang: Lang) {
  const wholeMinutes = Math.max(0, Math.round(minutes));
  const hours = Math.floor(wholeMinutes / 60);
  const remainder = wholeMinutes % 60;
  if (lang === "es") {
    if (!hours) return `${remainder} min`;
    return `${hours} h${remainder ? ` ${remainder} min` : ""}`;
  }
  return hours ? `${hours} hr${hours === 1 ? "" : "s"}${remainder ? ` ${remainder} min` : ""}` : `${remainder} min`;
}

function departureLabel(value: string, timeZone: string, lang: Lang) {
  try {
    return new Intl.DateTimeFormat(lang === "es" ? "es-MX" : "en-US", {
      timeZone, dateStyle: "medium", timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function validPath(path: RoutePoint[]) {
  return Array.isArray(path) && path.length > 1 &&
    path.every(point => Number.isFinite(point?.lat) && Number.isFinite(point?.lng) &&
      point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180);
}

function validSuccess(route: ReviewDrivingRoute | undefined): route is Extract<ReviewDrivingRoute, { success: true }> {
  if (!route?.success || !validPath(route.path) || !Number.isFinite(route.distanceKm) ||
    route.distanceKm < 0 || !Number.isFinite(route.durationMinutes) || route.durationMinutes < 0 ||
    !Number.isFinite(Date.parse(route.departureTime)) || !route.timeZone) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: route.timeZone }); return true; }
  catch { return false; }
}

export function ReviewDrivingMap({
  quoteId, lang, fromAddress, toAddress, endpoints, originWarehouse, destinationWarehouse,
  expectedFromAddress, expectedToAddress, expectedOriginBranchId, expectedDestinationBranchId,
  expectedOriginPlaceId, expectedDestinationPlaceId,
  savedReviewReady = true,
}: Props) {
  const identity = useMemo(
    () => savedRouteIdentity(fromAddress, toAddress, endpoints),
    [fromAddress, toAddress, endpoints],
  );
  const savedContextMatches = savedReviewReady && (expectedFromAddress === undefined || fromAddress.trim() === expectedFromAddress.trim()) &&
    (expectedToAddress === undefined || toAddress.trim() === expectedToAddress.trim()) &&
    (expectedOriginBranchId === undefined || endpoints?.from.branchId === expectedOriginBranchId) &&
    (expectedDestinationBranchId === undefined || endpoints?.to.branchId === expectedDestinationBranchId) &&
    (expectedOriginPlaceId === undefined || endpoints?.from.placeId === expectedOriginPlaceId) &&
    (expectedDestinationPlaceId === undefined || endpoints?.to.placeId === expectedDestinationPlaceId);
  const originLabel = endpoints?.from.branch?.address || fromAddress;
  const destinationLabel = endpoints?.to.branch?.address || toAddress;
  const missingAddress = !originLabel.trim() || !destinationLabel.trim();
  const routeQuery = useQuery<ReviewDrivingRoute, RouteFailure>({
    queryKey: ["review-driving-route", quoteId, identity],
    // Retain failed outcomes as explicit data too. TanStack considers an
    // error-only query stale when its key is selected again, even at Infinity.
    // Reopening a failed saved route must not silently call Google again.
    queryFn: async () => {
      try { return await requestSavedRoute(quoteId, identity); }
      catch (error) {
        const failure = error as RouteFailure;
        return { quoteId, endpointIdentity: identity, success: false,
          code: failure.status === 401 || failure.status === 403 ? "ACCESS_DENIED"
            : failure.code || "PROVIDER_UNAVAILABLE", distanceKm: null, durationMinutes: null };
      }
    },
    enabled: !!quoteId && !missingAddress && savedContextMatches,
    staleTime: Infinity,
    gcTime: 5 * 60 * 1000,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  });
  const [providerError, setProviderError] = useState<unknown>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerAttempt, setProviderAttempt] = useState(0);
  const route = routeQuery.data;
  const summary = validSuccess(route) ? route : null;
  const routeIsValid = summary !== null;

  useEffect(() => {
    if (!routeIsValid || !route?.success || !savedContextMatches) return;
    let active = true;
    let map: any;
    let polyline: any;
    const markers: any[] = [];
    const listeners: any[] = [];
    let bounds: any;
    let hostElement: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | undefined;
    setProviderLoading(true);
    setProviderError(null);
    const clearGoogleListeners = (target: any) => {
      try { window.google?.maps?.event?.clearInstanceListeners?.(target); } catch { /* Google may already be unavailable. */ }
    };
    const cleanupOverlays = () => {
      markers.forEach(marker => {
        marker.setMap(null);
        clearGoogleListeners(marker);
      });
      polyline?.setMap(null);
      if (polyline) clearGoogleListeners(polyline);
      if (map) clearGoogleListeners(map);
      listeners.forEach(listener => listener.remove?.());
      resizeObserver?.disconnect();
      hostElement?.replaceChildren();
      if (map) map = null;
    };
    const removeFailureListener = onGoogleMapsFailure(error => {
      if (active) {
        cleanupOverlays();
        setProviderLoading(false);
        setProviderError(error);
      }
    });
    void loadGoogleMaps().then((google: any) => {
      if (!active) return;
      const host = document.getElementById(`review-driving-map-${quoteId}`);
      if (!host || !google?.maps?.Map || !google?.maps?.Polyline || !google?.maps?.LatLngBounds) {
        setProviderLoading(false);
        setProviderError(new Error("maps_unavailable"));
        return;
      }
      hostElement = host;
      map = new google.maps.Map(host, {
        mapTypeControl: false, streetViewControl: false, fullscreenControl: true,
        clickableIcons: false, gestureHandling: "cooperative",
      });
      const path = route.path.map(point => ({ lat: point.lat, lng: point.lng }));
      bounds = new google.maps.LatLngBounds();
      path.forEach((point: RoutePoint) => bounds.extend(point));
      polyline = new google.maps.Polyline({
        map, path, geodesic: false, strokeColor: "#C85C3A", strokeOpacity: 0.94, strokeWeight: 5,
      });
      const markerIcon = (fillColor: string) => ({
        path: google.maps.SymbolPath.CIRCLE, fillColor, fillOpacity: 1, strokeColor: "#F8F3EA",
        strokeWeight: 3, scale: 9,
      });
      const makeTitle = (place: string, warehouse?: string | null) =>
        `${warehouse ? `U-Storage · ${warehouse} — ` : ""}${place}`;
      markers.push(new google.maps.Marker({
        map, position: path[0], title: makeTitle(originLabel, originWarehouse),
        label: { text: "O", color: "#F8F3EA", fontWeight: "700" }, icon: markerIcon("#286C62"),
      }));
      markers.push(new google.maps.Marker({
        map, position: path[path.length - 1], title: makeTitle(destinationLabel, destinationWarehouse),
        label: { text: "D", color: "#F8F3EA", fontWeight: "700" }, icon: markerIcon("#C85C3A"),
      }));
      const fit = () => { if (active && map && bounds) map.fitBounds(bounds, 36); };
      fit();
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(fit);
        resizeObserver.observe(host);
      } else {
        window.addEventListener("resize", fit);
        listeners.push({ remove: () => window.removeEventListener("resize", fit) });
      }
      setProviderLoading(false);
    }).catch(error => {
      if (active) {
        cleanupOverlays();
        setProviderLoading(false);
        setProviderError(error);
      }
    });
    return () => {
      active = false;
      removeFailureListener();
      cleanupOverlays();
    };
  }, [route, routeIsValid, savedContextMatches, quoteId, originLabel, destinationLabel, originWarehouse, destinationWarehouse, providerAttempt]);

  const retryProvider = () => {
    setProviderError(null);
    setProviderLoading(true);
    resetGoogleMapsLoader();
    setProviderAttempt(value => value + 1);
  };
  const failureCode = routeQuery.error?.code;
  const specificFailure = routeQuery.data && !routeQuery.data.success ? routeQuery.data.code : failureCode;
  const routeFailureMessage = specificFailure === "ACCESS_DENIED"
    ? tx(lang, "No tienes acceso a esta ruta. Revisa tu sesión y tus permisos.", "You cannot access this route. Check your session and permissions.")
    : specificFailure === "NO_ROUTE"
    ? tx(lang, "Google no encontró una ruta de conducción para estos puntos guardados.", "Google found no driving route for these saved endpoints.")
    : specificFailure === "RATE_LIMITED"
      ? tx(lang, "El servicio de rutas alcanzó su límite temporal. Reintenta manualmente más tarde.", "The route service reached its temporary limit. Retry manually later.")
      : specificFailure === "INVALID_ADDRESS"
        ? tx(lang, "Google no pudo reconocer una de las direcciones guardadas. Verifica los puntos guardados antes de volver a calcular.", "Google could not resolve one of the saved addresses. Verify the saved endpoints before calculating again.")
        : specificFailure === "ROUTE_CHANGED" || specificFailure === "STALE_ROUTE_RESPONSE"
          ? tx(lang, "Los puntos guardados cambiaron durante el cálculo. Espera la revisión actualizada y reintenta.", "The saved endpoints changed during calculation. Wait for the updated review, then retry.")
          : ["NOT_CONFIGURED", "ROUTES_NOT_ENABLED", "KEY_RESTRICTED", "BILLING_DISABLED", "REQUEST_DENIED"].includes(specificFailure || "")
            ? tx(lang, "Google Routes requiere configuración. El administrador debe revisar Routes API, restricciones de la clave del servidor y facturación.", "Google Routes needs configuration. An administrator must check Routes API, server-key restrictions and billing.")
            : routeQuery.isError || routeQuery.data?.success === false
        ? tx(lang, "No se pudo verificar la ruta guardada.", "The saved route could not be verified.")
        : "";
  const canRetryRoute = routeQuery.isError || (routeQuery.isSuccess && !routeIsValid);
  const distance = summary ? new Intl.NumberFormat(lang === "es" ? "es-MX" : "en-US", {
    maximumFractionDigits: 2, minimumFractionDigits: 0,
  }).format(summary.distanceKm) : "";

  return (
    <section className="overflow-hidden rounded-lg border border-border/70 bg-card" aria-label={tx(lang, "Mapa de conducción guardado", "Saved driving map")}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/60 px-3 py-3 sm:px-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 rounded-md bg-[#e9efe9] p-2 text-[#286C62]"><Route aria-hidden="true" className="h-4 w-4" /></span>
          <div>
            <h3 className="text-sm font-semibold">{tx(lang, "Ruta de conducción", "Driving route")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{tx(lang, "Calculada con los puntos guardados de la cotización.", "Calculated from the quote’s saved endpoints.")}</p>
          </div>
        </div>
        {canRetryRoute && savedContextMatches && !missingAddress && <Button type="button" variant="outline" size="sm" className="h-8 shrink-0" disabled={routeQuery.isFetching} onClick={() => void routeQuery.refetch()}>
          <RefreshCw aria-hidden="true" className={`mr-1.5 h-3.5 w-3.5 ${routeQuery.isFetching ? "animate-spin" : ""}`} />
          {tx(lang, "Reintentar ruta", "Retry route")}
        </Button>}
      </div>

      {!savedContextMatches ? (
        <div role="status" className="min-h-28 animate-pulse bg-[#f1eee7] px-4 py-5 text-sm text-muted-foreground">
          {tx(lang, "Esperando que la revisión cargue los puntos guardados más recientes…", "Waiting for the review to load the latest saved endpoints…")}
        </div>
      ) : missingAddress ? (
        <div className="flex min-h-28 items-center gap-3 px-4 py-5 text-sm text-muted-foreground">
          <MapPin aria-hidden="true" className="h-4 w-4 shrink-0" />
          <p>{tx(lang, "Falta una dirección guardada de origen o destino; no se puede mostrar la ruta.", "A saved origin or destination address is missing, so no route can be shown.")}</p>
        </div>
      ) : routeQuery.isPending ? (
        <div aria-label={tx(lang, "Cargando ruta guardada", "Loading saved route")} className="space-y-3 p-4">
          <div className="h-[230px] animate-pulse rounded-md bg-[#f1eee7] sm:h-[310px]" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-[#f1eee7]" />
        </div>
      ) : routeFailureMessage ? (
        <div role="status" className="flex min-h-28 flex-wrap items-center justify-between gap-3 px-4 py-5">
          <p className="max-w-2xl text-sm text-foreground">{routeFailureMessage}</p>
        </div>
      ) : !routeIsValid ? (
        <div role="status" className="min-h-24 px-4 py-5 text-sm text-muted-foreground">
          {tx(lang, "La respuesta de ruta no contiene geometría, métricas o una hora de referencia válidas.", "The route response has no valid geometry, metrics, or reference time.")}
        </div>
      ) : (
        <>
          {!!providerError && <div role="alert" className="flex min-h-32 flex-col items-start justify-center gap-3 px-4 py-5">
            <p className="max-w-2xl text-sm">{googleMapsErrorMessage(providerError, lang === "es", true)}</p>
            <Button type="button" variant="outline" size="sm" onClick={retryProvider}>
              <RefreshCw aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />{tx(lang, "Reintentar Google Maps", "Retry Google Maps")}
            </Button>
          </div>}
          <div className={providerError ? "hidden" : "relative"}>
            <div id={`review-driving-map-${quoteId}`} role="region" aria-label={tx(lang, `Mapa de conducción desde ${originLabel} hasta ${destinationLabel}`, `Driving map from ${originLabel} to ${destinationLabel}`)}
              className="h-[250px] w-full bg-[#e8e9df] sm:h-[340px]" />
            {providerLoading && <div role="status" aria-label={tx(lang, "Cargando Google Maps", "Loading Google Maps")}
              className="absolute inset-0 animate-pulse bg-[#e8e9df] p-4">
              <div className="h-full rounded-md border border-[#d2d4ca] bg-[#f1eee7]" />
            </div>}
          </div>
          {summary && <div tabIndex={0} aria-label={tx(lang, "Resumen accesible de la ruta de conducción", "Accessible driving route summary")}
            className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 bg-[#fbfaf6] px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-[#286C62] focus-visible:ring-inset">
            <div className="flex items-center gap-2 text-sm font-semibold tabular-nums">
              <span className="text-[#286C62]">{tx(lang, "O", "O")}</span><span aria-hidden="true" className="text-muted-foreground">→</span><span className="text-[#C85C3A]">{tx(lang, "D", "D")}</span>
              <span>{distance} km</span>
            </div>
            <p className="text-sm text-foreground">{durationLabel(summary.durationMinutes, lang)}</p>
            <p className="text-xs text-muted-foreground">{tx(lang, "Salida de referencia", "Reference departure")}: {departureLabel(summary.departureTime, summary.timeZone, lang)} · {summary.timeZone}</p>
            <p className="w-full text-xs leading-5 text-muted-foreground">{tx(lang, "Estimación de conducción únicamente; no representa carga, descarga ni una cita de servicio.", "Driving estimate only; it does not include loading, unloading, or a service appointment.")}</p>
          </div>}
        </>
      )}
      {(originWarehouse || destinationWarehouse) && <div className="sr-only">
        {originWarehouse && <span><Warehouse aria-hidden="true" />{originWarehouse}</span>}
        {destinationWarehouse && <span><Warehouse aria-hidden="true" />{destinationWarehouse}</span>}
      </div>}
    </section>
  );
}
