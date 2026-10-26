import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CircleHelp, MapPin, Plus, RefreshCw, Save, Search, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import type { CoverageGeometry } from "./coverage-api";
import { googleMapsErrorMessage, loadGoogleMaps, onGoogleMapsFailure, resetGoogleMapsLoader } from "./google-maps-loader";
import { validateCoverageGeometry } from "@shared/serviceCoverage";

type Branch = { id: string; name: string; address: string; lat: number | string; lng: number | string; googlePlaceId: string; cityId: string };
type State = {
  revision: number; enabled: boolean; allowIntercity: boolean; draftVersion: number; publishedVersion: number;
  draft: CoverageGeometry | null; published: CoverageGeometry | null;
  audit: Array<{ actorId: string; at: string; action: string; version: number }>; branches: Branch[];
};
type PublicStatus = { revision: number; enabled: boolean; allowIntercity: boolean; ready: boolean };
type GoogleMap = any;
declare global { interface Window { google?: any; } }
const tr = (es: boolean, a: string, b: string) => es ? a : b;

export function AdminCityCoverage({ cityId, cityName }: { cityId: string; cityName: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language === "es";
  const mapNode = useRef<HTMLDivElement>(null);
  const mapRef = useRef<GoogleMap>(null);
  const shapesRef = useRef<any[]>([]);
  const publishedShapesRef = useRef<any[]>([]);
  const branchesRef = useRef<any[]>([]);
  const pendingMarkersRef = useRef<any[]>([]);
  const listenerHandlesRef = useRef<any[]>([]);
  const loadVersionRef = useRef(0);
  const [data, setData] = useState<State | null>(null);
  const [geometry, setGeometry] = useState<CoverageGeometry | null>(null);
  const [loading, setLoading] = useState(true);
  const [mapError, setMapError] = useState("");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [mapReady, setMapReady] = useState(false);
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const pendingPathRef = useRef<Array<{ lat: number; lng: number }>>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const drawingRef = useRef(false);
  const [search, setSearch] = useState("");
  const [impact, setImpact] = useState<any>(null);
  const [message, setMessage] = useState("");
  const [publicStatus, setPublicStatus] = useState<PublicStatus | null>(null);
  const [testAddress, setTestAddress] = useState("");
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingAddress, setTestingAddress] = useState(false);

  const load = async () => {
    const version = ++loadVersionRef.current;
    setLoading(true); setMessage("");
    pendingPathRef.current = [];
    setPendingCount(0); drawingRef.current = false; setDrawing(false); setImpact(null);
    const activeMap = mapRef.current;
    if (activeMap) {
      (activeMap as any).__coverageGuide?.setMap(null);
      (activeMap as any).__coverageDraftPath = [];
      activeMap.setOptions?.({ disableDoubleClickZoom: false });
    }
    clearPendingMarkers();
    setData(null); setGeometry(null);
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/coverage`, { credentials: "include" });
      if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "load");
      const state = await response.json() as State;
      if (version !== loadVersionRef.current) return;
      setData(state); setGeometry(state.draft);
    } catch { if (version === loadVersionRef.current) setMessage(tr(es, "No se pudo cargar la cobertura. Intenta de nuevo.", "Coverage could not be loaded. Try again.")); }
    finally { if (version === loadVersionRef.current) setLoading(false); }
  };
  useEffect(() => { void load(); return () => { loadVersionRef.current++; }; }, [cityId]);
  useEffect(() => {
    let active = true;
    fetch("/api/coverage", { credentials: "include" })
      .then(async response => { if (!response.ok) throw new Error("coverage"); return response.json(); })
      .then((result) => { if (active) setPublicStatus(result); })
      .catch(() => { if (active) setPublicStatus(null); });
    return () => { active = false; };
  }, [cityId]);

  const serialize = () => {
    if (!window.google?.maps || !mapRef.current) return geometry;
    if (!shapesRef.current.length) return null;
    const coordinates = shapesRef.current.map(poly => {
      const path = poly.getPath();
      const ring: number[][] = [];
      for (let i = 0; i < path.getLength(); i++) { const p = path.getAt(i); ring.push([p.lng(), p.lat()]); }
      // MVC paths contain vertices, not GeoJSON's repeated closing coordinate.
      // Always add closure so moving the last vertex onto the first remains an
      // invalid zero-length edge instead of silently dropping that vertex.
      if (ring.length) ring.push([...ring[0]]);
      return [ring];
    });
    return coordinates.length ? { type: "MultiPolygon" as const, coordinates } : null;
  };
  const validationMessage = (value: unknown) => {
    try { validateCoverageGeometry(value); return ""; }
    catch (error) {
      const reason = error instanceof Error ? error.message.split(": ").slice(1).join(": ") : "";
      const messages: Record<string, [string, string]> = {
        "expected 1–20 polygons": ["Agrega entre 1 y 20 zonas.", "Add between 1 and 20 areas."],
        "holes are not supported": ["No se permiten huecos en una zona.", "Holes are not supported in an area."],
        "vertex limit": ["La zona necesita al menos 3 esquinas y no puede exceder el límite de vértices.", "An area needs at least 3 corners and cannot exceed the vertex limit."],
        coordinates: ["Hay coordenadas inválidas. Ajusta los vértices e inténtalo de nuevo.", "Some coordinates are invalid. Adjust the vertices and try again."],
        "ring must be closed": ["Cierra la zona antes de continuar.", "Close the area before continuing."],
        "antimeridian wrapping unsupported": ["La zona no puede cruzar el antimeridiano.", "Areas cannot cross the antimeridian."],
        "duplicate vertex": ["Hay esquinas duplicadas o un borde de longitud cero.", "Duplicate corners or a zero-length edge are not allowed."],
        "self intersection": ["La zona se cruza consigo misma. Ajusta sus esquinas.", "The area crosses itself. Adjust its corners."],
        "backtracking edge": ["Dos bordes se superponen en direcciones opuestas.", "Two edges overlap in opposite directions."],
        "degenerate ring": ["La zona no encierra un área. Separa sus esquinas.", "The area does not enclose a region. Spread its corners apart."],
        "overlapping disconnected areas": ["Las zonas separadas no pueden superponerse.", "Separate areas cannot overlap."],
      };
      const pair = messages[reason] || ["Revisa la geometría de la zona antes de continuar.", "Review the area geometry before continuing."];
      return tr(es, pair[0], pair[1]);
    }
  };
  const clearPendingMarkers = () => {
    pendingMarkersRef.current.forEach(marker => {
      marker.__coverageCloseListener?.remove?.();
      marker.setMap(null);
    });
    pendingMarkersRef.current = [];
  };
  const beginPending = (map: GoogleMap, google: any) => {
    const pending = pendingPathRef.current;
    (map as any).__coverageGuide?.setMap(null);
    (map as any).__coverageGuide = new google.maps.Polyline({ path: pending, map, strokeColor: "#c35b18", strokeWeight: 2 });
    clearPendingMarkers();
    pendingMarkersRef.current = pending.map((point, index) => {
      const marker = new google.maps.Marker({
        map, position: point, title: index === 0
          ? tr(es, "Clic para cerrar la zona", "Click to close the area")
          : tr(es, `Esquina ${index + 1}`, `Corner ${index + 1}`),
        zIndex: index === 0 ? 20 : 10,
        icon: index === 0 ? { path: google.maps.SymbolPath?.CIRCLE || "circle", scale: 9, fillColor: "#f4c84a", fillOpacity: 1, strokeColor: "#6e4515", strokeWeight: 3 }
          : { path: google.maps.SymbolPath?.CIRCLE || "circle", scale: 6, fillColor: "#fff8e6", fillOpacity: 1, strokeColor: "#9d4f18", strokeWeight: 2 },
      });
      if (index === 0) marker.__coverageCloseListener = marker.addListener("click", () => closePending());
      return marker;
    });
    setPendingCount(pending.length);
  };
  const closePending = () => {
    const map = mapRef.current;
    const pending = pendingPathRef.current;
    if (!map || pending.length < 3 || new Set(pending.map(p => `${p.lat},${p.lng}`)).size < 3) {
      setMessage(tr(es, "Agrega al menos 3 esquinas distintas antes de cerrar la zona.", "Add at least 3 distinct corners before closing the area."));
      return;
    }
    const google = window.google;
    (map as any).__coverageGuide?.setMap(null);
    clearPendingMarkers();
    const poly = new google.maps.Polygon({ paths: pending, map, editable: true, fillColor: "#f58a31", fillOpacity: .24, strokeColor: "#c35b18", strokeWeight: 3, zIndex: 2 });
    attachEditable(poly);
    shapesRef.current.push(poly);
    pendingPathRef.current = [];
    (map as any).__coverageDraftPath = [];
    setPendingCount(0);
    setDrawing(false); drawingRef.current = false;
    map.setOptions?.({ disableDoubleClickZoom: false });
    const nextGeometry = serialize();
    setGeometry(nextGeometry); setImpact(null);
    setMessage(validationMessage(nextGeometry) || "");
  };
  const attachEditable = (shape: any) => {
    const path = shape.getPath();
    shape.__coverageListeners = [];
    ["insert_at", "set_at", "remove_at"].forEach(eventName => {
      const handle = path.addListener(eventName, () => {
        const next = serialize();
        setGeometry(next); setImpact(null);
        setMessage(next ? validationMessage(next) : "");
      });
      shape.__coverageListeners.push(handle);
      listenerHandlesRef.current.push(handle);
    });
  };
  const removeShape = (shape: any) => {
    if (!shape) return;
    (shape.__coverageListeners || []).forEach((handle: any) => {
      handle?.remove?.();
      listenerHandlesRef.current = listenerHandlesRef.current.filter(item => item !== handle);
    });
    shape.setMap(null);
  };
  const cancelPending = () => {
    const map = mapRef.current;
    if (map) (map as any).__coverageGuide?.setMap(null);
    clearPendingMarkers();
    pendingPathRef.current = [];
    if (map) {
      (map as any).__coverageDraftPath = [];
      map.setOptions?.({ disableDoubleClickZoom: false });
    }
    drawingRef.current = false; setDrawing(false); setPendingCount(0); setMessage("");
  };
  const redraw = (map: GoogleMap, g: CoverageGeometry | null, published: CoverageGeometry | null, branches: Branch[]) => {
    listenerHandlesRef.current.forEach(handle => handle?.remove?.());
    listenerHandlesRef.current = [];
    shapesRef.current.forEach(p => p.setMap(null));
    publishedShapesRef.current.forEach(p => p.setMap(null));
    branchesRef.current.forEach(m => m.setMap(null));
    clearPendingMarkers();
    (map as any).__coverageGuide?.setMap(null);
    shapesRef.current = []; publishedShapesRef.current = []; branchesRef.current = [];
    if (published) for (const polygon of published.coordinates) {
      const path = polygon[0].slice(0, -1).map(([lng, lat]) => ({ lat, lng }));
      publishedShapesRef.current.push(new window.google.maps.Polygon({
        paths: path, map, editable: false, clickable: false, fillColor: "#7252a3", fillOpacity: .08,
        strokeColor: "#7252a3", strokeOpacity: .82, strokeWeight: 2, zIndex: 1,
      }));
    }
    if (g) for (const polygon of g.coordinates) {
      const path = polygon[0].slice(0, -1).map(([lng, lat]) => ({ lat, lng }));
      const shape = new window.google.maps.Polygon({
        paths: path, map, editable: true, fillColor: "#f58a31", fillOpacity: .24,
        strokeColor: "#c35b18", strokeWeight: 3, zIndex: 2,
      });
      attachEditable(shape);
      shapesRef.current.push(shape);
    }
    for (const branch of branches || []) {
      if (branch.lat == null || branch.lng == null || String(branch.lat).trim() === "" || String(branch.lng).trim() === "") continue;
      if (!Number.isFinite(Number(branch.lat)) || !Number.isFinite(Number(branch.lng))) continue;
      branchesRef.current.push(new window.google.maps.Marker({
        map, position: { lat: Number(branch.lat), lng: Number(branch.lng) }, title: branch.name,
        label: { text: cityName, color: "#423256", fontWeight: "700", fontSize: "10px" },
      }));
    }
    if (pendingPathRef.current.length) beginPending(map, window.google);
  };
  useEffect(() => {
    if (!mapNode.current || !data) return;
    let alive = true;
    setMapReady(false);
    const reportFailure = (error: unknown) => {
      if (!alive) return;
      setMapReady(false);
      setMapError(googleMapsErrorMessage(error, es, true));
    };
    const unsubscribe = onGoogleMapsFailure(reportFailure);
    loadGoogleMaps().then(google => {
      if (!alive || !mapNode.current) return;
      const firstLocatedBranch = data.branches.find(branch => branch.lat != null && branch.lng != null
        && String(branch.lat).trim() !== "" && String(branch.lng).trim() !== ""
        && Number.isFinite(Number(branch.lat)) && Number.isFinite(Number(branch.lng)));
      const center = firstLocatedBranch && { lat: Number(firstLocatedBranch.lat), lng: Number(firstLocatedBranch.lng) };
      const map = new google.maps.Map(mapNode.current, { center: center || { lat: 23.6, lng: -102.5 }, zoom: center ? 11 : 5, mapTypeControl: false, streetViewControl: false, fullscreenControl: false });
      mapRef.current = map;
      map.setOptions?.({ disableDoubleClickZoom: drawingRef.current });
      redraw(map, geometryRef.current, data.published, data.branches);
      (map as any).__coverageDraftPath = pendingPathRef.current;
      listenerHandlesRef.current.push(map.addListener("click", (event: any) => {
        if (!drawingRef.current || !event.latLng) return;
        const point = { lat: event.latLng.lat(), lng: event.latLng.lng() };
        const pending = (map as any).__coverageDraftPath || [];
        if (pending.some((existing: any) => existing.lat === point.lat && existing.lng === point.lng)) {
          setMessage(tr(es, "Esa esquina ya existe; elige otro punto.", "That corner already exists; choose another point."));
          return;
        }
        pending.push(point); (map as any).__coverageDraftPath = pending; pendingPathRef.current = pending;
        setMessage("");
        beginPending(map, google);
      }));
      setMapError("");
      setMapReady(true);
    }).catch(reportFailure);
    return () => {
      alive = false;
      unsubscribe();
      const map = mapRef.current;
      if (map) {
        (map as any).__coverageGuide?.setMap(null);
      }
      listenerHandlesRef.current.forEach(handle => handle?.remove?.());
      listenerHandlesRef.current = [];
      [...shapesRef.current, ...publishedShapesRef.current, ...branchesRef.current].forEach(item => item.setMap(null));
      clearPendingMarkers();
      shapesRef.current = []; publishedShapesRef.current = []; branchesRef.current = [];
      mapRef.current = null;
    };
  }, [data, cityId, mapAttempt, es]);
  const guardGeometryAction = () => {
    if (pendingPathRef.current.length) {
      setMessage(tr(es, "Cierra o cancela la zona pendiente antes de continuar.", "Close or cancel the pending area before continuing."));
      return false;
    }
    const current = serialize();
    if (current?.coordinates.length) {
      const issue = validationMessage(current);
      if (issue) { setMessage(issue); return false; }
    }
    return true;
  };

  const request = async (path: string, body: unknown) => {
    if (!data) return null;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/coverage${path}`, {
        method: path === "" ? "PUT" : "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(response.status === 409 ? "conflict" : "save"), { status: response.status });
      if (path === "/preview") { setImpact(result); return result; }
      setData(result); setGeometry(result.draft); return result;
    } catch (err: any) {
      setMessage(err.message === "conflict"
        ? tr(es, "La ciudad cambió en otra sesión. Tu dibujo local sigue intacto; conserva una copia antes de recargar.", "This city changed in another session. Your local drawing is intact; keep a copy before reloading.")
        : err.status === 422
          ? tr(es, "El servidor rechazó la geometría. Revisa los bordes y posibles superposiciones con otras ciudades. Tu dibujo local sigue intacto.", "The server rejected the geometry. Check edges and possible overlaps with other cities. Your local drawing is intact.")
          : tr(es, "No se guardaron los cambios; tu dibujo local sigue intacto.", "Changes were not saved; your local geometry is intact."));
      return null;
    } finally { setBusy(false); }
  };
  const saveDraft = () => {
    if (!guardGeometryAction()) return;
    return request("", { expectedRevision: data?.revision, geometry: serialize() });
  };
  const preview = async () => {
    if (!data || !guardGeometryAction()) return;
    const saved = await request("", { expectedRevision: data.revision, geometry: serialize() }) as State | null;
    if (saved) await request("/preview", { expectedRevision: saved.revision, geometry: saved.draft });
  };
  const publish = async () => {
    if (!data || !impact || !guardGeometryAction()) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/coverage/publish`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedRevision: data.revision, expectedDraftVersion: data.draftVersion }) });
      if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "publish");
      const updated = await response.json(); setData(updated); setGeometry(updated.draft); setImpact(null);
    } catch (err: any) { setMessage(err.message === "conflict" ? tr(es, "La cobertura cambió. Recarga y revisa el impacto otra vez.", "Coverage changed. Reload and review impact again.") : tr(es, "No se publicó la cobertura.", "Coverage was not published.")); }
    finally { setBusy(false); }
  };
  const updatePolicy = async (patch: { enabled?: boolean; allowIntercity?: boolean }) => {
    if (!data) return;
    setBusy(true);
    try {
      const response = await fetch("/api/admin/cities/coverage-policy", { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedRevision: data.revision, ...patch }) });
      if (!response.ok) throw new Error("policy");
      const updated = await response.json(); setData((old) => old ? { ...old, ...updated } : updated);
    } catch { setMessage(tr(es, "No se pudo actualizar la política.", "Policy could not be updated.")); }
    finally { setBusy(false); }
  };
  const searchCity = async () => {
    if (!search.trim()) return;
    try {
      const response = await fetch(`/api/places/autocomplete?${new URLSearchParams({ input: search, scope:"city", sessionToken: crypto.randomUUID(), countries: "mx,co,ar,cl,pe,ec,ve,gt,cr,pa" })}`, { credentials: "include" });
      if (!response.ok) throw new Error("search");
      const suggestions = (await response.json()).suggestions || [];
      const first = suggestions[0];
      if (!first) { setMessage(tr(es, "No encontramos ese lugar.", "No matching place found.")); return; }
      const details = await fetch(`/api/places/details/${encodeURIComponent(first.placeId)}`, { credentials: "include" });
      if (!details.ok) throw new Error("details");
      const result = await details.json(); const point = result.location || result.geometry?.location;
      const lat = typeof point?.lat === "function" ? point.lat() : Number(point?.lat);
      const lng = typeof point?.lng === "function" ? point.lng() : Number(point?.lng);
      const resolvedLat = Number(point?.latitude ?? lat);
      const resolvedLng = Number(point?.longitude ?? lng);
      if (!Number.isFinite(resolvedLat) || !Number.isFinite(resolvedLng)) throw new Error("location");
      mapRef.current?.panTo({ lat: resolvedLat, lng: resolvedLng });
    } catch { setMessage(tr(es, "La búsqueda de lugares no está disponible.", "Place search is unavailable.")); }
  };

  if (loading) return <div className="animate-pulse rounded-xl border bg-muted/40 p-6"><div className="h-4 w-48 rounded bg-muted" /><div className="mt-4 h-56 rounded-lg bg-muted" /></div>;
  return <section className="mt-5 rounded-xl border border-[#e5d8c9] bg-[#fffdf9] p-4 sm:p-5" aria-label={tr(es, "Cobertura de servicio", "Service coverage")}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[.16em] text-[#a4561c]">{tr(es, "Área de servicio", "Service area")}</p>
        <h3 className="mt-1 text-lg font-semibold text-[#35271d]">{cityName}</h3>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">{tr(es, "Dibuja varias zonas independientes. Los cambios son borrador hasta revisar impacto y publicar.", "Draw separate service zones. Changes remain drafts until reviewed and explicitly published.")}</p>
      </div>
      <Badge variant={data?.publishedVersion ? "secondary" : "outline"}>{data?.publishedVersion ? `${tr(es, "Publicado", "Published")} · v${data.publishedVersion}` : tr(es, "Sin publicar", "Not published")}</Badge>
    </header>
    <div className="mt-4 grid gap-3 rounded-lg border bg-white p-3 sm:grid-cols-2">
      <label className="flex items-center justify-between gap-4 text-sm"><span><strong>{tr(es, "Validar cobertura", "Enforce coverage")}</strong><span className="block text-xs text-muted-foreground">{tr(es, "La activación requiere una geometría publicada y lista.", "Activation requires a published, ready geometry.")}</span></span><Switch checked={data?.enabled || false} disabled={busy} onCheckedChange={enabled => void updatePolicy({ enabled })} /></label>
      <label className="flex items-center justify-between gap-4 border-t pt-3 text-sm sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0"><span><strong>{tr(es, "Permitir entre ciudades", "Allow intercity")}</strong><span className="block text-xs text-muted-foreground">{tr(es, "Control administrativo para operaciones futuras.", "Admin-only control for future operations.")}</span></span><Switch checked={data?.allowIntercity || false} disabled={busy} onCheckedChange={allowIntercity => void updatePolicy({ allowIntercity })} /></label>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
      <span className={publicStatus?.ready ? "font-medium text-emerald-800" : "font-medium text-amber-800"}>
        {tr(es, "Preparación:", "Readiness:")} {publicStatus ? publicStatus.ready ? tr(es, "Lista", "Ready") : tr(es, "Requiere configuración", "Needs setup") : tr(es, "No verificada", "Unverified")}
      </span>
      <span className="text-muted-foreground">{tr(es, "Validación:", "Coverage enforcement:")} {data?.enabled ? tr(es, "Activa", "Enabled") : tr(es, "Desactivada", "Off")}</span>
      <span className="text-muted-foreground">{tr(es, "Intercity:", "Intercity:")} {data?.allowIntercity ? tr(es, "Permitido", "Allowed") : tr(es, "Desactivado", "Off")}</span>
    </div>
    <div className="mt-3 rounded-lg border bg-white p-3">
      <p className="text-sm font-semibold">{tr(es, "Probar una dirección", "Test an address")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{tr(es, "La elegibilidad se resuelve en el servidor; no se usan coordenadas del navegador.", "Eligibility is resolved by the server; browser coordinates are not used.")}</p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Input value={testAddress} onChange={event => setTestAddress(event.target.value)} placeholder={tr(es, "Escribe una dirección completa", "Enter a full address")} />
        <Button variant="outline" disabled={!testAddress.trim() || testingAddress || pendingCount > 0} onClick={async () => {
          if (!guardGeometryAction()) return;
          setTestingAddress(true); setTestResult(null);
          try {
            const response = await fetch(`/api/admin/cities/${cityId}/coverage/test`, {
              method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                expectedRevision: data?.revision,
                geometry: serialize(),
                fromAddress: testAddress.trim(),
              }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw Object.assign(new Error("Address test failed"), { code: result.code, status: response.status });
            const inside = result.inside ?? result.ok;
            setTestResult({
              ok: Boolean(inside),
              text: inside
                ? tr(es, "La dirección está dentro del borrador actual.", "Address is inside the current draft.")
                : tr(es, "La dirección está fuera del borrador actual.", "Address is outside the current draft."),
            });
          } catch (error) {
            const code = (error as { code?: string }).code;
            const conflict = (error as { status?: number }).status === 409;
            setTestResult({ ok: false, text: conflict
              ? tr(es, "La cobertura cambió en otra sesión. Tu dibujo local se conserva.", "Coverage changed in another session. Your local drawing is preserved.")
              : code === "COVERAGE_UNRESOLVED"
                ? tr(es, "No pudimos ubicar la dirección. Prueba una dirección completa.", "We could not resolve the address. Try a full address.")
                : tr(es, "No se pudo consultar la dirección. Esto no indica que esté fuera de cobertura. Intenta de nuevo.", "The address could not be checked. This does not mean it is outside coverage. Please retry.") });
          } finally { setTestingAddress(false); }
        }}>{testingAddress ? tr(es, "Verificando…", "Checking…") : tr(es, "Verificar", "Check")}</Button>
      </div>
      {testResult && <p role="status" className={`mt-2 text-sm ${testResult.ok ? "text-emerald-800" : "text-amber-800"}`}>{testResult.text}</p>}
    </div>
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{tr(es, "La cobertura y los traslados entre ciudades son controles separados. Activa intercity solo cuando las operaciones estén preparadas.", "Coverage and intercity moves are separate controls. Enable intercity only when operations are ready.")}</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <div className="flex min-w-48 flex-1 gap-2"><Input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === "Enter" && void searchCity()} placeholder={tr(es, "Buscar ciudad o lugar", "Search a city or place")} /><Button variant="outline" size="icon" onClick={() => void searchCity()} aria-label={tr(es, "Buscar", "Search")}><Search className="h-4 w-4" /></Button></div>
      <Button disabled={!mapReady || drawing} variant="outline" onClick={() => { pendingPathRef.current = []; setPendingCount(0); drawingRef.current = true; setDrawing(true); mapRef.current?.setOptions?.({ disableDoubleClickZoom: true }); setMessage(tr(es, "Haz clic en 3 o más esquinas distintas. Después cierra o cancela la zona.", "Click at 3 or more distinct corners, then close or cancel the area.")); }}><Plus className="mr-2 h-4 w-4" />{tr(es, "Dibujar zona", "Draw area")}</Button>
      {drawing && <>
        <Button disabled={pendingCount < 3} onClick={closePending}>{tr(es, "Cerrar polígono", "Close polygon")}{pendingCount > 0 ? ` · ${pendingCount}` : ""}</Button>
        <Button variant="outline" onClick={cancelPending}>{tr(es, "Cancelar zona", "Cancel area")}</Button>
      </>}
      <Button variant="outline" disabled={!shapesRef.current.length} onClick={() => { const shape = shapesRef.current.pop(); removeShape(shape); const next = serialize(); setGeometry(next); setImpact(null); setMessage(next ? validationMessage(next) : ""); }}><Trash2 className="mr-2 h-4 w-4" />{tr(es, "Eliminar última zona", "Delete last area")}</Button>
      <Button variant="outline" disabled={!shapesRef.current.length} onClick={() => { shapesRef.current.forEach(removeShape); shapesRef.current = []; setGeometry(null); setImpact(null); setMessage(""); }}><Trash2 className="mr-2 h-4 w-4" />{tr(es, "Borrar todo", "Clear all")}</Button>
    </div>
    <div className="relative mt-3 overflow-hidden rounded-xl border bg-[#eee9e1]">
      <div ref={mapNode} data-testid="admin-coverage-map" className="h-[320px] w-full sm:h-[410px]" />
      {mapError && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#eee9e1] p-6 text-center"><CircleHelp className="h-8 w-8 text-amber-700" /><p className="text-sm">{mapError}</p><Button variant="outline" onClick={() => { resetGoogleMapsLoader(); setMapError(""); setMapAttempt(value => value + 1); }}><RefreshCw className="mr-2 h-4 w-4" />{tr(es, "Reintentar mapa", "Retry map")}</Button></div>}
      {drawing && <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-white/95 px-3 py-2 text-xs shadow">{tr(es, "Esquinas pendientes", "Pending corners")}: {pendingCount} · {tr(es, "El marcador inicial también cierra la zona.", "Click the distinct starting marker to close.")}</div>}
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span><MapPin className="mr-1 inline h-3.5 w-3.5" />{tr(es, "Sucursales oficiales", "Official branches")}: {data?.branches.length || 0} · {tr(es, "No se muestran pines no verificados.", "Unverified pins are never shown.")}</span>
      <span>{tr(es, "Zonas publicadas", "Published areas")}: {data?.published?.coordinates.length || 0} · {tr(es, "Borrador actual", "Current draft")}: {geometry?.coordinates.length || 0}</span>
    </div>
    <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
      <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[#7252a3]" />{tr(es, "Cobertura publicada", "Published coverage")}</span>
      <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[#f58a31]" />{tr(es, "Borrador editable", "Editable draft")}</span>
    </div>
    {!!geometry?.coordinates.length && <div className="mt-2 flex flex-wrap gap-2" aria-label={tr(es, "Borradores dibujados", "Drawn draft areas")}>
      {geometry.coordinates.map((_, index) => <Button key={`zone-${index}`} variant="outline" size="sm" onClick={() => {
        removeShape(shapesRef.current[index]);
        shapesRef.current.splice(index, 1);
        const next = serialize(); setGeometry(next); setMessage(next ? validationMessage(next) : "");
        setImpact(null);
      }}>{tr(es, "Eliminar zona", "Delete area")} {index + 1} <Trash2 className="ml-2 h-3.5 w-3.5" /></Button>)}
    </div>}
    {message && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}
    <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
      <Button variant="outline" disabled={busy || pendingCount > 0} onClick={() => void saveDraft()}><Save className="mr-2 h-4 w-4" />{tr(es, "Guardar borrador", "Save draft")}</Button>
      <Button variant="outline" disabled={busy || !geometry || pendingCount > 0} onClick={() => void preview()}><Check className="mr-2 h-4 w-4" />{tr(es, "Revisar impacto", "Review impact")}</Button>
      <Button disabled={busy || !impact || pendingCount > 0} onClick={() => void publish()}><Send className="mr-2 h-4 w-4" />{tr(es, "Publicar cobertura", "Publish coverage")}</Button>
    </div>
    {impact && <div className="mt-4 rounded-xl border border-[#e5d8c9] bg-white p-4" aria-live="polite">
      <h4 className="font-semibold">{tr(es, "Impacto de este borrador", "Draft impact")}</h4>
      <p className="mt-1 text-sm text-muted-foreground">{impact.editableQuoteCount} {tr(es, "cotizaciones editables · compromisos confirmados preservados:", "editable quotes · immutable commitments preserved:")} {impact.immutableCommitmentsPreserved ? tr(es, "Sí", "Yes") : tr(es, "No", "No")}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase text-emerald-800">{tr(es, "Incluidas", "Included")}</p>{(impact.includedBranches || []).map((b: any) => <p key={b.id} className="mt-1 text-sm">{b.name}</p>)}</div><div><p className="text-xs font-semibold uppercase text-amber-800">{tr(es, "Excluidas", "Excluded")}</p>{(impact.excludedBranches || []).map((b: any) => <p key={b.id} className="mt-1 text-sm">{b.name}</p>)}</div></div>
      <p className="mt-3 text-xs text-muted-foreground">{tr(es,"El conteo incluye todas las cotizaciones editables que se verificarán en su próximo cambio de dirección o finalización; no significa que todas queden excluidas. No se reescriben compromisos históricos.","The count includes all editable quotes to revalidate on their next address edit or finalization, not necessarily quotes excluded by this change. Historical commitments are not rewritten.")}</p>
      <Button className="mt-4" disabled={busy} onClick={() => void publish()}>{tr(es, "Confirmar y publicar", "Confirm and publish")}</Button>
    </div>}
    {!!data?.audit?.length && <details className="mt-4 border-t pt-3"><summary className="cursor-pointer text-sm font-medium">{tr(es, "Historial de revisión", "Review history")}</summary><div className="mt-2 space-y-1 text-xs text-muted-foreground">{data.audit.map((a, index) => <p key={`${a.version}-${index}`}>{new Date(a.at).toLocaleString(es ? "es-MX" : "en-US")} · {a.action} · v{a.version}</p>)}</div></details>}
  </section>;
}
