import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PlatformSelect } from "@/components/ui/platform-select";
import { CredentialReview } from "@/components/dispatch/ServiceAllocation";
import { useOperationalSetup } from "@/hooks/useOperationalSetup";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { Link } from "wouter";

type Credentials = {
  person: { id: string; name: string };
  profile: { capabilities: string[]; habitualVehicleId: string | null; version: number };
  approvals: Record<string, { status: string; valid: boolean; reason?: string }>;
  decisions: Array<{ function: string; status: string; reason?: string }>;
  requirements: Array<{ id: string; nameEs: string; state: string; documentId?: string }>;
  affectedServices: Array<{ id: string; assignmentId: string }>;
  canReview: boolean;
};
type FleetVehicle = { id: string; name: string };
export function PersonnelCapabilities({ personId, companyId, lang, operationsView = false }: { personId: string; companyId: string; lang: "es" | "en"; operationsView?: boolean }) {
  const es = lang === "es";
  const t = (a: string, b: string) => es ? a : b;
  const admin = operationsView;
  const access = useOperationalSetup(admin);
  const get = usePartnerRequest();
  const selectedCompanyId = usePartnerCompany()?.active?.company.id;
  const scopeMatches = admin || (!!selectedCompanyId && companyId === selectedCompanyId);
  const canManage = !admin && scopeMatches && access.can("fleet:manage");
  const base = `/api/${admin ? "admin" : "partner"}/dispatch/personnel/${encodeURIComponent(personId)}/credentials?companyId=${encodeURIComponent(companyId)}`;
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["person-capabilities", base, selectedCompanyId], enabled: scopeMatches && !!personId && !!companyId, retry: false, queryFn: ({ signal }) => get<Credentials>(base, { signal }) });
  const fleet = useQuery({ queryKey: ["person-capabilities-fleet", companyId], enabled: !admin && scopeMatches && !!companyId, retry: false, queryFn: ({ signal }) => get<FleetVehicle[]>("/api/partner/dispatch/fleet", { signal }) });
  const [capabilities, setCapabilities] = useState<string[] | null>(null);
  const [habitualVehicleId, setHabitualVehicleId] = useState<string | null | undefined>();
  const [reviewOpen, setReviewOpen] = useState(false);
  useEffect(() => { setCapabilities(null); setHabitualVehicleId(undefined); setReviewOpen(false); }, [personId, companyId]);
  const mutation = useMutation({
    mutationFn: () => get(`/api/partner/dispatch/personnel/${encodeURIComponent(personId)}/preferences`, { method: "PATCH", body: JSON.stringify({ expectedCompanyId: companyId, expectedVersion: query.data?.profile.version, capabilities: capabilities ?? query.data?.profile.capabilities ?? [], habitualVehicleId: habitualVehicleId === undefined ? query.data?.profile.habitualVehicleId ?? null : habitualVehicleId }) }),
    onSuccess: () => { setCapabilities(null); setHabitualVehicleId(undefined); void queryClient.invalidateQueries({ queryKey: ["person-capabilities", base] }); void queryClient.invalidateQueries({ queryKey: ["partner-personnel"] }); },
  });
  if (query.isLoading) return <div role="status" className="h-24 animate-pulse rounded-lg bg-[#f2edf3]" />;
  if (query.isError) return <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{(query.error as Error).message}<Button size="sm" variant="outline" className="ml-2" onClick={() => void query.refetch()}>{t("Reintentar", "Retry")}</Button></div>;
  if (!query.data) return null;
  const data = query.data;
  const chosen = capabilities ?? data.profile.capabilities;
  const reviewPerson = { id: data.person.id, name: data.person.name, capabilities: data.profile.capabilities, habitualVehicleId: data.profile.habitualVehicleId, approvals: {}, available: true };
  return <Card className="border-[#e9dfeb]"><CardHeader className="pb-3"><CardTitle className="text-base">{t("Funciones y credenciales", "Capabilities & credentials")}</CardTitle><p className="text-sm text-muted-foreground">{admin ? t("Vista de Operaciones: las aprobaciones dependen de la autoridad explícita del servidor.", "Operations view: approvals rely on explicit server authority.") : t("El gerente configura funciones y unidad habitual; no aprueba credenciales.", "Managers set capabilities and habitual unit; they do not approve credentials.")}</p></CardHeader><CardContent className="space-y-4">
    {!admin && <>
      <Link href={`/mover/dashboard/documents?crewId=${encodeURIComponent(personId)}&partnerCompany=${encodeURIComponent(companyId)}`} className="inline-flex rounded-md border px-3 py-2 text-sm font-semibold text-[#824b85] hover:bg-[#f8f3f9]">{t("Ver o cargar evidencia", "View or upload evidence")}</Link>
      <div className="flex flex-wrap gap-3">{(["driver", "helper"] as const).map(role => <label key={role} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><input disabled={!canManage} type="checkbox" checked={chosen.includes(role)} onChange={e => setCapabilities(e.target.checked ? [...chosen, role] : chosen.filter(item => item !== role))} />{role === "driver" ? t("Conductor", "Driver") : t("Auxiliar de carga", "Moving assistant")}</label>)}</div>
      <div><label className="text-sm font-medium">{t("Unidad habitual", "Habitual vehicle")}</label><PlatformSelect disabled={!canManage} className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm" value={habitualVehicleId === undefined ? data.profile.habitualVehicleId || "" : habitualVehicleId || ""} onChange={e => setHabitualVehicleId(e.target.value || null)}><option value="">{t("Sin unidad habitual", "No habitual vehicle")}</option>{(fleet.data || []).map(vehicle => <option key={vehicle.id} value={vehicle.id}>{vehicle.name}</option>)}</PlatformSelect></div>
      <Button size="sm" disabled={!canManage || mutation.isPending || (capabilities === null && habitualVehicleId === undefined)} onClick={() => mutation.mutate()}>{mutation.isPending ? t("Guardando…", "Saving…") : t("Guardar preferencias", "Save preferences")}</Button>
      {!canManage && <p className="text-xs text-muted-foreground">{t("Acceso de solo lectura.", "Read-only access.")}</p>}
      {mutation.isError && <p role="alert" className="text-sm text-rose-800">{(mutation.error as Error).message}</p>}
    </>}
    <div><h3 className="mb-2 text-sm font-semibold">{t("Aprobaciones vigentes", "Current approvals")}</h3><div className="space-y-2">{(["driver", "helper"] as const).map(role => { const approval = data.approvals?.[role]; return <div key={role} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"><span className="font-medium">{role === "driver" ? t("Conductor", "Driver") : t("Auxiliar de carga", "Moving assistant")}</span><Badge variant={approval?.valid ? "secondary" : "outline"}>{approval?.valid ? t("Vigente", "Valid") : approval?.status || t("Sin aprobar", "Not approved")}</Badge>{approval?.reason && <p className="w-full text-xs text-muted-foreground">{approval.reason}</p>}</div>; })}</div></div>
    <div><h3 className="mb-2 text-sm font-semibold">{t("Historial de decisiones", "Decision history")}</h3>{data.decisions?.length ? <div className="space-y-1">{data.decisions.map((decision, index) => <p key={`${decision.function}-${index}`} className="border-b py-2 text-sm">{decision.function}: {decision.status} · {decision.reason || "—"}</p>)}</div> : <p className="text-sm text-muted-foreground">{t("Sin decisiones registradas.", "No decisions recorded.")}</p>}</div>
    <div><h3 className="mb-2 text-sm font-semibold">{t("Requisitos", "Requirements")}</h3>{data.requirements?.map(item => <p key={item.id} className="flex justify-between gap-2 border-b py-2 text-sm"><span>{item.nameEs || item.id}</span><Badge variant="outline">{item.state}</Badge></p>)}</div>
    {!!data.affectedServices?.length && <div><h3 className="mb-2 text-sm font-semibold">{t("Servicios afectados / próximos", "Affected / upcoming services")}</h3>{data.affectedServices.map(service => <p key={service.id} className="text-sm">#{service.assignmentId || service.id}</p>)}</div>}
    {admin && data.canReview && <><Button size="sm" variant="outline" onClick={() => setReviewOpen(true)}>{t("Abrir revisión de credenciales", "Open credential review")}</Button><CredentialReview person={reviewOpen ? reviewPerson : null} companyId={companyId} lang={lang} onClose={() => setReviewOpen(false)} /></>}
  </CardContent></Card>;
}
