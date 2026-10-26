import { useEffect, useRef, useState } from "react";
import { AlertTriangle, MapPin, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { googleMapsErrorMessage, loadGoogleMaps, onGoogleMapsFailure, resetGoogleMapsLoader } from "./google-maps-loader";
import type { CoverageResult } from "./coverage-api";

type PublicCity = { id: string; name: string; nameEs: string | null; timezone: string; geometry: { type: "MultiPolygon"; coordinates: number[][][][] } };
type PublicBranch = { id: string; name: string; address: string; lat: number | string; lng: number | string; googlePlaceId: string; cityId: string };
type PublicCoverage = { revision: number; enabled: boolean; allowIntercity: boolean; ready: boolean; cities: PublicCity[]; branches: PublicBranch[] };
type MapStatus = "loading" | "ready" | "error";

declare global { interface Window { google?: any; } }
const text = (es: boolean, esText: string, enText: string) => es ? esText : enText;
const isLocated = (item: { lat: number | string; lng: number | string }) =>
  item.lat != null && item.lng != null && String(item.lat).trim() !== "" && String(item.lng).trim() !== ""
  && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng));
function pointInGeometry(lat: number, lng: number, geometry: PublicCity["geometry"] | null | undefined) {
  return (geometry?.coordinates || []).some(polygon => {
    const [outer = []] = polygon;
    let inside = false;
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
      const [xi, yi] = outer[i]; const [xj, yj] = outer[j];
      const crosses = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || Number.EPSILON) + xi);
      if (crosses) inside = !inside;
    }
    return inside;
  });
}

export function CoverageRecoveryMap({ open, evidence, isSpanish }: {
  open: boolean; evidence?: CoverageResult | null; isSpanish: boolean;
}) {
  const node = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);
  const [coverage, setCoverage] = useState<PublicCoverage | null>(null);
  const [dataStatus, setDataStatus] = useState<MapStatus>("loading");
  const [mapStatus, setMapStatus] = useState<MapStatus>("loading");
  const [dataAttempt, setDataAttempt] = useState(0);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [mapError, setMapError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    setDataStatus("loading");
    fetch("/api/coverage", { credentials: "include" })
      .then(async response => {
        if (!response.ok) throw new Error("coverage unavailable");
        return response.json() as Promise<PublicCoverage>;
      })
      .then(result => {
        if (!active) return;
        setCoverage(result);
        setDataStatus("ready");
      })
      .catch(() => { if (active) setDataStatus("error"); });
    return () => { active = false; };
  }, [open, dataAttempt]);

  useEffect(() => {
    if (!open || !coverage || !node.current) return;
    let active = true;
    setMapStatus("loading");
    const reportFailure = (error: unknown) => {
      if (!active) return;
      setMapError(googleMapsErrorMessage(error, isSpanish));
      setMapStatus("error");
    };
    const unsubscribe = onGoogleMapsFailure(reportFailure);
    loadGoogleMaps().then(google => {
      if (!active || !node.current) return;
      overlaysRef.current.forEach(item => item.setMap?.(null));
      overlaysRef.current = [];
      const resultPoints = [evidence?.from?.point, evidence?.to?.point].filter(
        (point): point is { lat: number; lng: number } => Boolean(
          point && Number.isFinite(point.lat) && Number.isFinite(point.lng),
        ),
      );
      const firstCityGeometry = coverage.cities.find(city => city.geometry?.coordinates?.length)?.geometry;
      const firstRing = firstCityGeometry?.coordinates?.[0]?.[0] || [];
      const centroid = firstRing.length ? firstRing.reduce(
        (sum, [lng, lat]) => ({ lat: sum.lat + lat / firstRing.length, lng: sum.lng + lng / firstRing.length }),
        { lat: 0, lng: 0 },
      ) : null;
      const center = resultPoints[0] || centroid || { lat: 23.6, lng: -102.5 };
      const map = new google.maps.Map(node.current, {
        center, zoom: resultPoints.length ? 10 : centroid ? 7 : 5,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
        clickableIcons: false,
      });
      mapRef.current = map;
      const localeName = (city: PublicCity) => isSpanish && city.nameEs ? city.nameEs : city.name;
      const evidenceCityIds = new Set([evidence?.from?.cityId, evidence?.to?.cityId].filter(Boolean));
      for (const city of coverage.cities || []) {
        const polygons = city.geometry?.coordinates || [];
        for (const polygon of polygons) {
          const paths = polygon.filter(ring => ring.length).map(ring => ring.slice(0, -1).map(([lng, lat]) => ({ lat, lng })));
          if (!paths.length) continue;
          overlaysRef.current.push(new google.maps.Polygon({
            paths, map, clickable: false, fillColor: "#d98232", fillOpacity: .18,
            strokeColor: "#99531f", strokeOpacity: .84, strokeWeight: 2,
          }));
        }
        const ring = polygons[0]?.[0] || [];
        if (ring.length) {
          const centerPoint = ring.reduce(
            (sum, [lng, lat]) => ({ lat: sum.lat + lat / ring.length, lng: sum.lng + lng / ring.length }),
            { lat: 0, lng: 0 },
          );
          const label = document.createElement("div");
          label.className = "rounded-md border border-[#c9b8a8] bg-[#fffaf2]/95 px-2 py-1 text-xs font-semibold text-[#38291f] shadow-sm";
          label.textContent = localeName(city);
          const labelOverlay = new google.maps.OverlayView();
          labelOverlay.onAdd = function() {
            this.labelElement = label;
            this.getPanes().floatPane.appendChild(label);
          };
          labelOverlay.draw = function() {
            const projection = this.getProjection();
            const position = projection.fromLatLngToDivPixel(new google.maps.LatLng(centerPoint.lat, centerPoint.lng));
            if (position) {
              label.style.position = "absolute";
              label.style.transform = `translate(${position.x}px, ${position.y}px) translate(-50%, -50%)`;
            }
          };
          labelOverlay.onRemove = function() { label.remove(); };
          labelOverlay.setMap(map);
          overlaysRef.current.push(labelOverlay);
        }
      }
      for (const branch of coverage.branches || []) {
        if (!isLocated(branch) || (evidenceCityIds.size && !evidenceCityIds.has(branch.cityId))) continue;
        const city = coverage.cities.find(candidate => candidate.id === branch.cityId);
        if (!city || !pointInGeometry(Number(branch.lat), Number(branch.lng), city.geometry)) continue;
        overlaysRef.current.push(new google.maps.Marker({
          map, position: { lat: Number(branch.lat), lng: Number(branch.lng) },
          title: `${branch.name} · ${branch.address}`,
          label: { text: "U", color: "#fff", fontWeight: "700" },
          icon: {
            path: google.maps.SymbolPath.CIRCLE, scale: 10, fillColor: "#4f3c67",
            fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2,
          },
        }));
      }
      const pins = [
        { label: text(isSpanish, "Origen", "Origin"), point: evidence?.from?.point },
        { label: text(isSpanish, "Destino", "Destination"), point: evidence?.to?.point },
      ];
      for (const endpoint of pins) {
        if (!endpoint.point || !Number.isFinite(endpoint.point.lat) || !Number.isFinite(endpoint.point.lng)) continue;
        overlaysRef.current.push(new google.maps.Marker({
          map, position: endpoint.point, title: endpoint.label, zIndex: 1000,
          label: { text: endpoint.label, color: "#7c2d21", fontWeight: "700" },
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#c34a34", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
        }));
      }
      if (resultPoints.length > 1) {
        const bounds = new google.maps.LatLngBounds();
        resultPoints.forEach(point => bounds.extend(point));
        map.fitBounds(bounds, 48);
      }
      setMapStatus("ready");
    }).catch(reportFailure);
    return () => {
      active = false;
      unsubscribe();
      if (mapRef.current) window.google?.maps?.event?.clearInstanceListeners(mapRef.current);
      mapRef.current = null;
      overlaysRef.current.forEach(item => item.setMap?.(null));
      overlaysRef.current = [];
    };
  }, [open, coverage, evidence, isSpanish, mapAttempt]);

  const retryMap = () => {
    resetGoogleMapsLoader();
    setMapStatus("loading");
    setMapAttempt(value => value + 1);
  };
  return <section className="mt-4 overflow-hidden rounded-xl border border-[#e3d6c7] bg-[#f4eee5]" aria-label={text(isSpanish, "Mapa de cobertura", "Service coverage map")}>
    <div className="flex items-center justify-between gap-3 border-b border-[#e3d6c7] bg-[#fffaf2] px-3 py-2">
      <span className="flex items-center gap-2 text-sm font-semibold text-[#38291f]"><MapPin className="h-4 w-4 text-[#af5a23]" />{text(isSpanish, "Zonas publicadas", "Published service areas")}</span>
      {coverage && <span className="text-[11px] text-muted-foreground">{text(isSpanish, "Revisión", "Revision")} {coverage.revision}</span>}
    </div>
    <div className="relative">
      <div ref={node} className="h-[290px] w-full sm:h-[340px]" data-testid="coverage-recovery-map" />
      {(dataStatus === "loading" || mapStatus === "loading") && <div className="absolute inset-0 flex items-center justify-center bg-[#f4eee5]/90">
        <div className="w-[min(22rem,calc(100%-2rem))] space-y-3 rounded-lg border bg-white p-4 shadow-sm" role="status" aria-live="polite">
          <div className="h-3 w-36 animate-pulse rounded bg-[#e5d8cb]" /><div className="h-3 w-56 animate-pulse rounded bg-[#eee5db]" /><div className="h-24 animate-pulse rounded bg-[#eee5db]" />
          <p className="text-xs text-muted-foreground">{text(isSpanish, "Cargando el área de servicio…", "Loading the service area…")}</p>
        </div>
      </div>}
      {(dataStatus === "error" || mapStatus === "error") && <div className="absolute inset-0 flex items-center justify-center bg-[#f4eee5]/95 p-4">
        <div className="w-[min(24rem,100%)] rounded-xl border border-amber-200 bg-white p-4 text-center shadow-sm">
          <AlertTriangle className="mx-auto h-6 w-6 text-amber-700" />
          <p className="mt-2 text-sm font-semibold text-[#38291f]">{text(isSpanish, "El mapa no está disponible", "The map is unavailable")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{dataStatus === "error"
            ? text(isSpanish, "No pudimos cargar las zonas públicas.", "We couldn’t load the public service areas.")
             : mapError}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => {
            if (dataStatus === "error") setDataAttempt(value => value + 1);
            if (mapStatus === "error") retryMap();
          }}><RefreshCw className="mr-2 h-4 w-4" />{text(isSpanish, "Reintentar", "Retry")}</Button>
        </div>
      </div>}
    </div>
    {coverage && !coverage.allowIntercity && <p className="border-t border-[#e3d6c7] bg-[#fff8e9] px-3 py-2 text-xs text-[#6f4c1e]">
      {text(isSpanish, "Solo traslados dentro de la misma ciudad cubierta; los traslados entre ciudades no están habilitados.", "Moves are limited to the same covered city; intercity routes are not enabled.")}
    </p>}
    <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-[#e3d6c7] bg-[#fffaf2] px-3 py-2 text-[11px] text-[#5c4c40]">
      <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[#d98232]/70" />{text(isSpanish, "Polígono publicado", "Published service area")}</span>
      <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#4f3c67]" />{text(isSpanish, "Sucursal oficial", "Official branch")}</span>
      {(evidence?.from?.point || evidence?.to?.point) && <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#c34a34]" />{text(isSpanish, "Punto de dirección verificado", "Resolved address point")}</span>}
    </div>
    {dataStatus === "ready" && !coverage?.cities?.length && <p className="border-t bg-white px-3 py-2 text-xs text-muted-foreground">{text(isSpanish, "No hay zonas publicadas todavía.", "No service areas are published yet.")}</p>}
  </section>;
}
