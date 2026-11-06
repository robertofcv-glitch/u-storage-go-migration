import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PlatformSelect } from "@/components/ui/platform-select";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";

/** Exact-target reviewed maintenance. This UI cannot enable a historical flag,
 * infer a replacement role, reset other assignments or send invitations. */
export function PlatformAuthorityReview({ self = false }: { self?: boolean }) {
  const { i18n } = useTranslation(), es = i18n.language.startsWith("es");
  const client = useQueryClient();
  const [opened, setOpened] = useState(false), [targetUserId, setTarget] = useState(""), [roleId, setRole] = useState("");
  const [preview, setPreview] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const eligibility = useQuery<{ eligible: boolean; availableRoot?: boolean; targetUserId?: string; roleId?: string }>({
    queryKey: ["/api/admin/platform-authority/self"], enabled: self, retry: false,
  });
  const report = useQuery<any>({ queryKey: ["/api/admin/platform-authority/report"], enabled: opened && !self, retry: false });
  if (self && eligibility.data?.availableRoot) return <section className="space-y-3 rounded-xl border bg-card p-4">
    <h2 className="font-semibold">{es ? "Rol Super Admin asignado" : "Assigned Super Admin role"}</h2>
    <p className="text-sm">{es ? "Conserva tus demás asignaciones. Selecciona este rol explícitamente para abrir la gestión de acceso."
      : "Your other assignments are preserved. Explicitly select this role to open access management."}</p>
    <Button disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { await apiRequest("POST", "/api/admin/active-platform-role", { role: "super_admin" }); window.location.assign("/admin/dashboard/roles"); }
      catch { setError(es ? "No se pudo verificar la asignación actual." : "The current assignment could not be verified."); setBusy(false); }
    }}>{es ? "Seleccionar Super Admin y continuar" : "Select Super Admin and continue"}</Button>
    {error && <p role="alert">{error}</p>}
  </section>;
  if (self && !eligibility.data?.eligible) return null;
  const selected = self ? eligibility.data! : { targetUserId, roleId };
  const command = async (apply: boolean) => {
    setError(""); setBusy(true);
    try {
      const response = await apiRequest("POST", `/api/admin/platform-authority/${apply ? "apply" : "preview"}`, {
        targetUserId: selected.targetUserId, roleId: selected.roleId,
        ...(apply ? { approvedDigest: preview.digest } : {}),
      });
      const result = await response.json();
      if (apply) {
        setPreview(null);
        await client.invalidateQueries();
        if (self) window.location.assign("/account");
      } else setPreview(result);
    } catch { setError(es ? "No se aprobó ningún cambio. Actualiza la revisión antes de reintentar."
      : "No change was approved. Refresh the review before retrying."); }
    finally { setBusy(false); }
  };
  return <section className="space-y-3 rounded-xl border bg-card p-4" aria-label={es ? "Revisión de autoridad" : "Authority reconciliation"}>
    <h2 className="font-semibold">{self ? es ? "Revisar acceso administrativo anterior" : "Review legacy administrator access"
      : es ? "Revisar permisos históricos" : "Review historical permissions"}</h2>
    <p className="text-sm text-muted-foreground">{es
      ? "Los indicadores históricos ya no autorizan acciones. La revisión no modifica asignaciones ni envía invitaciones. Cada cambio requiere una cuenta y una identidad de rol exactas."
      : "Historical flags no longer authorize actions. Inspection does not change assignments or send invitations. Every change requires an exact account and retained role identity."}</p>
    {!self && <Button variant="outline" onClick={() => setOpened(!opened)}>{es ? "Ver informe" : "Open report"}</Button>}
    {opened && !self && <div className="space-y-3">
      {report.isError && <p role="alert">{es ? "No se pudo verificar el informe." : "Report could not be verified."}</p>}
      {report.data && <>
        <details><summary>{es ? "Diferencias y propuestas exactas" : "Exact differences and proposals"}</summary>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(report.data, null, 2)}</pre></details>
        <label className="block text-sm">{es ? "Cuenta exacta" : "Exact account"}
          <PlatformSelect value={targetUserId} onChange={event => { setTarget(event.target.value); setPreview(null); }}>
            <option value="">{es ? "Seleccionar cuenta" : "Select account"}</option>
            {report.data.accounts.map((account: any) => <option key={account.id} value={account.id}>
              {account.fullName || account.id} · {account.email || account.id}
            </option>)}
          </PlatformSelect>
        </label>
        <label className="block text-sm">{es ? "Identidad del rol" : "Retained role identity"}
          <PlatformSelect value={roleId} onChange={event => { setRole(event.target.value); setPreview(null); }}>
            <option value="">{es ? "Seleccionar rol" : "Select role"}</option>
            {report.data.definitions.filter((role: any) => role.isActive && !role.retired).map((role: any) =>
              <option key={role.id} value={role.id}>{role.name} · {role.slug} · {role.id}</option>)}
          </PlatformSelect>
        </label>
      </>}
    </div>}
    {(self || opened && report.data) && <Button variant="outline" disabled={busy || !selected.targetUserId || !selected.roleId}
      onClick={() => void command(false)}>{es ? "Preparar vista previa sin cambios" : "Preview without changes"}</Button>}
    {preview && <div className="space-y-3">
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(preview, null, 2)}</pre>
      <Button disabled={busy} onClick={() => void command(true)}>{es ? "Aprobar esta asignación exacta" : "Approve this exact assignment"}</Button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
