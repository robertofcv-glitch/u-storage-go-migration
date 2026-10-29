import { useQuery } from "@tanstack/react-query";
import { Redirect, Link, useRoute, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";

/** Resolve legacy user IDs without guessing a company for multi-company owners. */
export default function MoverCompatibility() {
  const [, params] = useRoute("/admin/dashboard/movers/:moverId");
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  const scope = JSON.stringify([identity.sessionId, identity.data?.user?.id, access?.activePlatformRole, access?.effectivePermissions]);
  const search = useSearch();
  const query = useQuery<{ id: string }>({
    queryKey: ["mover-legacy-resolution", params?.moverId, scope], retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/operations/partners/legacy/${encodeURIComponent(params!.moverId)}`, { signal, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    },
  });
  if (query.isLoading) return <p role="status">{es ? "Abriendo empresa…" : "Opening company…"}</p>;
  if (query.isError || !query.data) return <section className="space-y-4 rounded-xl border p-6">
    <p role="alert">{es ? "No se pudo identificar una sola empresa Mover. Selecciona la empresa en el directorio." : "A single Mover company could not be identified. Choose the company in the directory."}</p>
    <Link className="underline" href="/admin/dashboard/partners">{es ? "Directorio de Movers" : "Mover directory"}</Link>
  </section>;
  const target = new URLSearchParams(search);
  if (!target.has("section")) target.set("section", window.location.hash === "#documents" ? "documents" : "overview");
  return <Redirect to={`/admin/dashboard/partners/${encodeURIComponent(query.data.id)}?${target}${window.location.hash}`} />;
}
