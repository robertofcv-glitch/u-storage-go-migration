import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";
import { AccountIdentity } from "@/components/AccountIdentity";

type Impact = {
  digest: string;
  role: { slug: string };
  assignments: { id: string; userId: string; isActive: boolean; fullName?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null }[];
  invitations: { id: string; status: string; deliveryStatus: string; fullName?: string; email?: string }[];
  selections: { id: string }[];
};
export function RoleRetirementDialog({ id, open, onOpenChange, onRetired, es }: {
  id: string; open: boolean; onOpenChange: (open: boolean) => void; onRetired: () => void; es: boolean;
}) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState("");
  const [resolve, setResolve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const impact = useQuery<Impact>({ queryKey: [`/api/admin/platform-roles/${id}/impact`], enabled: open, staleTime: 0 });
  const data = impact.data;
  const active = data?.assignments.filter(row => row.isActive) || [];
  const pending = data?.invitations.filter(row => ["draft", "pending"].includes(row.status)) || [];
  const needsResolution = !!(active.length || pending.length || data?.selections.length);
  return <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
      <AlertDialogHeader>
        <AlertDialogTitle>{es ? "Eliminar acceso y retirar rol" : "Delete access and retire role"}</AlertDialogTitle>
        <AlertDialogDescription>{es
          ? "El rol se retira permanentemente del catálogo. Se conservan su identidad y evidencia histórica. No se concede ningún rol de reemplazo. Puedes cancelar y reasignar usuarios primero."
          : "The role is permanently retired from the catalog. Its identity and historical evidence are retained. No replacement access is granted. You can cancel and reassign users first."}</AlertDialogDescription>
      </AlertDialogHeader>
      {impact.isPending && <p role="status">{es ? "Cargando impacto…" : "Loading impact…"}</p>}
      {impact.isError && <p role="alert">{es ? "No se pudo verificar el impacto." : "Impact could not be verified."}</p>}
      {data && <>
        <p className="text-sm">{active.length} {es ? "asignaciones activas" : "active assignments"} · {pending.length} {es ? "invitaciones abiertas" : "open invitations"} · {data.selections.length} {es ? "sesiones con este rol seleccionado" : "selected-role sessions"}</p>
        {!!active.length && <ul className="space-y-2 text-sm">{active.map(row => <li key={row.id}>
          <a className="underline" href={`/admin/dashboard/users/${encodeURIComponent(row.userId)}?section=access`}><AccountIdentity account={row} /></a>
        </li>)}</ul>}
        {!!pending.length && <ul className="space-y-2 text-sm">{pending.map(row => <li key={row.id}><AccountIdentity account={row} /> · {row.status} · {row.deliveryStatus}</li>)}</ul>}
        <details className="text-xs"><summary>{es ? "Inspeccionar referencias" : "Inspect references"}</summary>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap">{JSON.stringify({ assignments: data.assignments, invitations: data.invitations, sessions: data.selections }, null, 2)}</pre>
        </details>
        {needsResolution && <label className="flex gap-3 text-sm">
          <Checkbox checked={resolve} onCheckedChange={v => setResolve(v === true)} />
          {es ? "Revocar las asignaciones e invitaciones abiertas. Las sesiones perderán este acceso y deberán seleccionar otro rol autorizado."
            : "Revoke assignments and open invitations. Sessions will lose this access and must explicitly select another assigned role."}
        </label>}
        <label className="space-y-2 text-sm block">{es ? "Escribe la identidad para confirmar" : "Type the identity to confirm"}: <code>{data.role.slug}</code>
          <Input aria-label={es ? "Confirmar identidad del rol" : "Confirm role identity"} value={confirm} onChange={e => setConfirm(e.target.value)} />
        </label>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>{es ? "Cancelar" : "Cancel"}</AlertDialogCancel>
        <Button variant="destructive" disabled={busy || !data || impact.isFetching || confirm !== data.role.slug || (needsResolution && !resolve)}
          onClick={async () => {
            setBusy(true); setError("");
            try {
              await apiRequest("DELETE", `/api/admin/platform-roles/${id}`, { digest: data!.digest, confirmSlug: confirm, resolveReferences: resolve });
              await qc.invalidateQueries({ queryKey: ["/api/admin/platform-roles"] });
              await qc.invalidateQueries({ queryKey: ["/api/impersonate/current"] });
              onRetired();
            } catch (e) { setError((e as Error).message); void impact.refetch(); }
            finally { setBusy(false); }
          }}>{es ? "Retirar permanentemente" : "Retire permanently"}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
