import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { useClientCompanies } from "@/hooks/useClientCompanies";
import { createQueryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { installNavigationBlocker } from "@/lib/navigationGuard";

type Workspace = {
  id: string; role: string; name: string; signal: AbortSignal;
  retire: () => void; refresh: () => Promise<unknown>; markClean: () => void;
  companies: ReturnType<typeof useClientCompanies>["data"];
  loading: boolean; error: boolean; authorized: boolean; accessKey: string;
  change: (id: string, force?: boolean) => void; markDirty: () => void;
};
const Context = createContext<Workspace | null>(null);
export const useClientWorkspace = () => useContext(Context);

/** Capture scope at render, never read a mutable global when a request resolves. */
export function useClientFetch() {
  const workspace = useClientWorkspace();
  return useCallback(async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (workspace) headers.set("X-Client-Workspace", workspace.id);
    const response = await window.fetch(url, { ...init, headers, credentials: "include",
      signal: workspace ? (init?.signal ? AbortSignal.any([workspace.signal, init.signal]) : workspace.signal) : init?.signal });
    if (workspace && response.status === 403 && response.headers.get("X-Client-Workspace-Denied") === "true") workspace.retire();
    return response;
  }, [workspace]);
}

export function ClientWorkspaceProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [location, navigate] = useLocation();
  const search = useSearch();
  const query = useClientCompanies();
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get("workspace") || "personal");
  const [dirty, setDirty] = useState(false);
  const [denied, setDenied] = useState("");
  const previousLocation = useRef(location);
  const companies = query.isError ? [] : query.data?.companies || [];
  const active = companies.find((entry: any) => entry.company.id === selected);
  const authorized = denied !== selected && (selected === "personal" || (query.isSuccess && !!active));
  const change = useCallback((id: string, force = false) => {
    if (!force && dirty && !window.confirm(es ? "¿Descartar los cambios sin guardar antes de cambiar de espacio?" : "Discard unsaved changes before switching workspace?")) return;
    setDirty(false);
    setDenied("");
    setSelected(id);
    navigate(`${location}?workspace=${encodeURIComponent(id)}`, { replace: force });
  }, [dirty, es, location, navigate]);
  useEffect(() => {
    if (!dirty) return;
    return installNavigationBlocker(navigate => {
      if (window.confirm(es ? "¿Descartar los cambios sin guardar?" : "Discard unsaved changes?")) {
        setDirty(false);
        navigate();
      }
    });
  }, [dirty, es]);
  useEffect(() => {
    const requested = new URLSearchParams(search).get("workspace");
    if (previousLocation.current !== location) { setDirty(false); previousLocation.current = location; }
    if (requested && requested !== selected) {
      // History/direct URLs are revalidated just like selector changes.
      if (dirty && !window.confirm(es ? "¿Descartar los cambios sin guardar?" : "Discard unsaved changes?")) {
        navigate(`${location}?workspace=${encodeURIComponent(selected)}`, { replace: true });
      } else { setDirty(false); setSelected(requested); }
    } else if (!requested) navigate(`${location}?workspace=${encodeURIComponent(selected)}`, { replace: true });
  }, [search, location, selected, dirty, es, navigate]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const accessKey = `${selected}:${active?.membership.id}:${active?.membership.role}:${authorized}`;
  const abort = useMemo(() => new AbortController(), [accessKey]);
  const value = useMemo(() => ({
    id: selected, role: active?.membership.role || "owner",
    name: active?.company.name || (es ? "Personal" : "Personal"), signal: abort.signal,
    retire: () => { abort.abort(); setDenied(selected); void query.refetch(); },
    refresh: () => query.refetch(),
    markClean: () => setDirty(false),
    companies: query.isError ? undefined : query.data,
    loading: query.isLoading, error: query.isError, authorized, accessKey,
    change, markDirty: () => setDirty(true),
  }), [selected, active, es, abort, query.refetch, query.data, query.isError, query.isLoading, authorized, accessKey, change]);
  useEffect(() => () => abort.abort(), [abort]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Only page data/forms retire on scope changes; the shell keeps its query client and DOM. */
export function ClientWorkspaceContent({ children }: { children: ReactNode }) {
  const workspace = useClientWorkspace();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  if (!workspace) throw new Error("ClientWorkspaceContent requires ClientWorkspaceProvider");
  return <>
    {workspace.error && <div role="alert" className="mb-4 rounded-lg border p-3">
      <p>{es ? "No se pudo verificar el acceso a las empresas." : "Could not verify company access."}</p>
      <Button variant="outline" onClick={() => workspace.refresh()}>{es ? "Reintentar verificación" : "Retry verification"}</Button>
    </div>}
    {workspace.authorized ? <WorkspaceData key={workspace.accessKey} onDirty={workspace.markDirty}>{children}</WorkspaceData> :
      <div role="status"><p>{workspace.loading ? (es ? "Verificando el acceso al espacio…" : "Verifying workspace access…") : workspace.error ? (es ? "No se pudo verificar el espacio seleccionado. No se ha abierto otro espacio." : "Could not verify the selected workspace. No other workspace was opened.") : (es ? "No tienes acceso al espacio seleccionado. No se ha abierto otro espacio." : "The selected workspace is unavailable. No other workspace was opened.")}</p><Button variant="outline" onClick={() => workspace.change("personal", true)}>{es ? "Abrir Personal" : "Open Personal"}</Button></div>}
  </>;
}

function WorkspaceData({ children, onDirty }: { children: ReactNode; onDirty: () => void }) {
  const [client] = useState(createQueryClient);
  useEffect(() => () => { void client.cancelQueries(); client.clear(); }, [client]);
  return <QueryClientProvider client={client}><div onChangeCapture={onDirty}>{children}</div></QueryClientProvider>;
}
