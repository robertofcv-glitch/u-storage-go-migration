import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CircleHelp, MapPin, Plus, RefreshCw, Save, Search, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import type { CoverageGeometry } from "./coverage-api";
import { googleMapsErrorMessage, loadGoogleMaps, onGoogleMapsFailure, resetGoogleMapsLoader } from "./google-maps-loader";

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
  const [data, setData] = useState<State | null>(null);
  const [geometry, setGeometry] = useState<CoverageGeometry | null>(null);
  const [loading, setLoading] = useState(true);
  const [mapError, setMapError] = useState("");
  const [mapAttempt, setMapAttempt] = useState(0);
  const [mapReady, setMapReady] = useState(false);
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;
  const pendingPathRef = useRef<Array<{ lat: number; lng: number }>>([]);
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
    setLoading(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/coverage`, { credentials: "include" });
      if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "load");
      const state = await response.json() as State;
      setData(state); setGeometry(state.draft);
    } catch { setMessage(tr(es, "No se pudo cargar la cobertura. Intenta de nuevo.", "Coverage could not be loaded. Try again.")); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [cityId]);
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
      if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push([...ring[0]]);
      return [ring];
    });
    return coordinates.length ? { type: "MultiPolygon" as const, coordinates } : null;
  };
  const redraw = (map: GoogleMap, g: CoverageGeometry | null, published: CoverageGeometry | null, branches: Branch[]) => {
    shapesRef.current.forEach(p => p.setMap(null));
    publishedShapesRef.current.forEach(p => p.setMap(null));
    branchesRef.current.forEach(m => m.setMap(null));
    shapesRef.current = []; publishedShapesRef.current = []; branchesRef.current = [];
    if (published) for (const polygon of published.coordinates) {
      const path = polygon[0].slice(0, -1).map(([lng, lat]) => ({ lat, lng }));
      publishedShapesRef.current.push(new window.google.maps.Polygon({
        paths: path, map, editable: false, fillColor: "#7252a3", fillOpacity: .08,
        strokeColor: "#7252a3", strokeOpacity: .82, strokeWeight: 2, zIndex: 1,
      }));
    }
    if (g) for (const polygon of g.coordinates) {
      const path = polygon[0].slice(0, -1).map(([lng, lat]) => ({ lat, lng }));
      const shape = new window.google.maps.Polygon({
        paths: path, map, editable: true, fillColor: "#f58a31", fillOpacity: .24,
        strokeColor: "#c35b18", strokeWeight: 3, zIndex: 2,
      });
      const editablePath = shape.getPath();
      ["insert_at", "set_at", "remove_at"].forEach(eventName => editablePath.addListener(eventName, () => { setGeometry(serialize()); setImpact(null); }));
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
      redraw(map, geometryRef.current, data.published, data.branches);
      (map as any).__coverageDraftPath = pendingPathRef.current;
      if (pendingPathRef.current.length) (map as any).__coverageGuide = new google.maps.Polyline({ path: pendingPathRef.current, map, strokeColor: "#c35b18", strokeWeight: 2 });
      map.addListener("click", (event: any) => {
        if (!drawingRef.current || !event.latLng) return;
        const point = { lat: event.latLng.lat(), lng: event.latLng.lng() };
        const pending = (map as any).__coverageDraftPath || [];
        pending.push(point); (map as any).__coverageDraftPath = pending; pendingPathRef.current = pending;
        (map as any).__coverageGuide?.setMap(null);
        (map as any).__coverageGuide = new google.maps.Polyline({ path: pending, map, strokeColor: "#c35b18", strokeWeight: 2 });
      });
      map.addListener("dblclick", () => {
        const pending = (map as any).__coverageDraftPath || [];
        if (pending.length < 3) return;
        (map as any).__coverageGuide?.setMap(null);
        const poly = new google.maps.Polygon({ paths: pending, map, editable: true, fillColor: "#f58a31", fillOpacity: .24, strokeColor: "#c35b18", strokeWeight: 3, zIndex: 2 });
        const editablePath = poly.getPath();
        ["insert_at", "set_at", "remove_at"].forEach(eventName => editablePath.addListener(eventName, () => { setGeometry(serialize()); setImpact(null); }));
        shapesRef.current.push(poly); (map as any).__coverageDraftPath = []; pendingPathRef.current = [];
        setGeometry(serialize()); setImpact(null); setDrawing(false); drawingRef.current = false;
      });
      setMapError("");
      setMapReady(true);
    }).catch(reportFailure);
    return () => {
      alive = false;
      unsubscribe();
      const map = mapRef.current;
      if (map) {
        window.google?.maps?.event?.clearInstanceListeners(map);
        (map as any).__coverageGuide?.setMap(null);
      }
      [...shapesRef.current, ...publishedShapesRef.current, ...branchesRef.current].forEach(item => item.setMap(null));
      shapesRef.current = []; publishedShapesRef.current = []; branchesRef.current = [];
      mapRef.current = null;
    };
  }, [data, cityId, mapAttempt, es]);
  useEffect(() => {
    if (mapRef.current && data) redraw(mapRef.current, geometry, data.published, data.branches);
  }, [geometry, data?.published, data?.branches]);

  const request = async (path: string, body: unknown) => {
    if (!data) return null;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/cities/${cityId}/coverage${path}`, {
        method: path === "" ? "PUT" : "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(response.status === 409 ? "conflict" : result.message || "save");
      if (path === "/preview") { setImpact(result); return result; }
      setData(result); setGeometry(result.draft); return result;
    } catch (err: any) {
      setMessage(err.message === "conflict" ? tr(es, "La ciudad cambió en otra sesión. Recarga antes de guardar.", "This city changed in another session. Reload before saving.") : tr(es, "No se guardaron los cambios; tu dibujo local sigue intacto.", "Changes were not saved; your local geometry is intact."));
      return null;
    } finally { setBusy(false); }
  };
  const saveDraft = () => request("", { expectedRevision: data?.revision, geometry: serialize() });
  const preview = async () => {
    if (!data) return;
    const saved = await request("", { expectedRevision: data.revision, geometry: serialize() }) as State | null;
    if (saved) await request("/preview", { expectedRevision: saved.revision, geometry: saved.draft });
  };
  const publish = async () => {
    if (!data || !impact) return;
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
        <Button variant="outline" disabled={!testAddress.trim() || testingAddress} onClick={async () => {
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
            if (!response.ok) throw Object.assign(new Error(result.message || "Address test failed"), { code: result.code });
            const inside = result.inside ?? result.ok;
            setTestResult({
              ok: Boolean(inside),
              text: inside
                ? tr(es, "La dirección está dentro del borrador actual.", "Address is inside the current draft.")
                : result.code || tr(es, "La dirección está fuera del borrador actual.", "Address is outside the current draft."),
            });
          } catch (error) {
            const code = (error as { code?: string }).code;
            setTestResult({ ok: false, text: code || (error instanceof Error ? error.message : tr(es, "No se pudo verificar.", "Could not verify.")) });
          } finally { setTestingAddress(false); }
        }}>{testingAddress ? tr(es, "Verificando…", "Checking…") : tr(es, "Verificar", "Check")}</Button>
      </div>
      {testResult && <p role="status" className={`mt-2 text-sm ${testResult.ok ? "text-emerald-800" : "text-amber-800"}`}>{testResult.text}</p>}
    </div>
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{tr(es, "La cobertura y los traslados entre ciudades son controles separados. Activa intercity solo cuando las operaciones estén preparadas.", "Coverage and intercity moves are separate controls. Enable intercity only when operations are ready.")}</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <div className="flex min-w-48 flex-1 gap-2"><Input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === "Enter" && void searchCity()} placeholder={tr(es, "Buscar ciudad o lugar", "Search a city or place")} /><Button variant="outline" size="icon" onClick={() => void searchCity()} aria-label={tr(es, "Buscar", "Search")}><Search className="h-4 w-4" /></Button></div>
      <Button disabled={!mapReady} variant={drawing ? "default" : "outline"} onClick={() => { const next = !drawing; drawingRef.current = next; setDrawing(next); pendingPathRef.current = []; (mapRef.current as any).__coverageDraftPath = []; if (!next) (mapRef.current as any).__coverageGuide?.setMap(null); if (next) setMessage(tr(es, "Haz clic en 3 o más puntos y doble clic para cerrar la zona.", "Click 3 or more points, then double-click to close the area.")); }}><Plus className="mr-2 h-4 w-4" />{drawing ? tr(es, "Dibujando…", "Drawing…") : tr(es, "Dibujar zona", "Draw area")}</Button>
      <Button variant="outline" disabled={!geometry?.coordinates.length} onClick={() => { shapesRef.current.at(-1)?.setMap(null); shapesRef.current.pop(); setGeometry(serialize()); setImpact(null); }}><Trash2 className="mr-2 h-4 w-4" />{tr(es, "Eliminar última zona", "Delete last area")}</Button>
      <Button variant="outline" onClick={() => { shapesRef.current.forEach(s => s.setMap(null)); shapesRef.current = []; setGeometry(null); setImpact(null); }}><Trash2 className="mr-2 h-4 w-4" />{tr(es, "Borrar todo", "Clear all")}</Button>
    </div>
    <div className="relative mt-3 overflow-hidden rounded-xl border bg-[#eee9e1]">
      <div ref={mapNode} data-testid="admin-coverage-map" className="h-[320px] w-full sm:h-[410px]" />
      {mapError && <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#eee9e1] p-6 text-center"><CircleHelp className="h-8 w-8 text-amber-700" /><p className="text-sm">{mapError}</p><Button variant="outline" onClick={() => { resetGoogleMapsLoader(); setMapError(""); setMapAttempt(value => value + 1); }}><RefreshCw className="mr-2 h-4 w-4" />{tr(es, "Reintentar mapa", "Retry map")}</Button></div>}
      {drawing && <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-white/95 px-3 py-2 text-xs shadow">{tr(es, "Clic para añadir puntos · doble clic para cerrar", "Click to add vertices · double-click to close")}</div>}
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
        shapesRef.current[index]?.setMap(null);
        shapesRef.current.splice(index, 1);
        setGeometry(serialize());
        setImpact(null);
      }}>{tr(es, "Eliminar zona", "Delete area")} {index + 1} <Trash2 className="ml-2 h-3.5 w-3.5" /></Button>)}
    </div>}
    {message && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{message}</p>}
    <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
      <Button variant="outline" disabled={busy} onClick={() => void saveDraft()}><Save className="mr-2 h-4 w-4" />{tr(es, "Guardar borrador", "Save draft")}</Button>
      <Button variant="outline" disabled={busy || !geometry} onClick={() => void preview()}><Check className="mr-2 h-4 w-4" />{tr(es, "Revisar impacto", "Review impact")}</Button>
      <Button disabled={busy || !impact} onClick={() => void publish()}><Send className="mr-2 h-4 w-4" />{tr(es, "Publicar cobertura", "Publish coverage")}</Button>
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
