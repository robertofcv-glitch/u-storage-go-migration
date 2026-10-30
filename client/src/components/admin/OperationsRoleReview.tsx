import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { apiRequest } from "@/lib/queryClient";

export function OperationsRoleReview({ sourceId, es, onApplied }: { sourceId: string; es: boolean; onApplied: () => void }) {
  const [open, setOpen] = useState(false), [identity, setIdentity] = useState(""), [approve, setApprove] = useState(false);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const query = useQuery<any>({
    queryKey: ["/api/admin/platform-roles/operations-review", sourceId],
    queryFn: async () => (await apiRequest("GET", `/api/admin/platform-roles/operations-review?sourceId=${encodeURIComponent(sourceId)}`)).json(),
    enabled: open, staleTime: 0,
  });
  const plan = query.data;
  return <section className="rounded-lg border p-4 space-y-3">
    <Button variant="outline" onClick={() => setOpen(v => !v)}>{es ? "Revisar duplicado de Operaciones" : "Review Operations duplicate"}</Button>
    {open && <>
      <p className="text-sm">{es
        ? "Esta revisión usa la identidad exacta, no el nombre. No se aplican cambios automáticamente. La política canónica no se modifica."
        : "This review uses the exact identity, not the display name. Nothing is applied automatically. The canonical policy is not changed."}</p>
      {query.isError && <p role="alert">{es ? "No se pudo cargar la revisión." : "Review could not be loaded."}</p>}
      {plan && <>
        <details><summary>{es ? "Políticas, cuentas, invitaciones y sesiones afectadas" : "Affected policies, accounts, invitations and sessions"}</summary>
          <pre className="max-h-80 overflow-auto text-xs whitespace-pre-wrap">{JSON.stringify(plan, null, 2)}</pre>
        </details>
        {plan.held.map((reason: string) => <p key={reason} role="alert" className="text-sm text-destructive">{reason}</p>)}
        {plan.review.map((reason: string) => <p key={reason} className="text-sm">{reason}</p>)}
        {!plan.held.length && !plan.completed && <>
          <label className="block text-sm">{es ? "Confirma el ID duplicado exacto" : "Confirm the exact duplicate ID"}: <code>{sourceId}</code>
            <Input aria-label={es ? "ID duplicado" : "Duplicate ID"} value={identity} onChange={e => setIdentity(e.target.value)} />
          </label>
          <label className="flex gap-3 text-sm"><Checkbox checked={approve} onCheckedChange={v => setApprove(v === true)} />
            {es ? "Revisé y apruebo la identidad y todos los cambios de acceso mostrados." : "I reviewed and approve the identity and every displayed access change."}</label>
          <Button disabled={busy || query.isFetching || identity !== sourceId || !approve} onClick={async () => {
            setBusy(true); setError("");
            try {
              await apiRequest("POST", "/api/admin/platform-roles/operations-review", { sourceId, digest: plan.digest,
                confirmDuplicateIdentity: true, approvePolicyDifferences: approve });
              await qc.invalidateQueries({ queryKey: ["/api/admin/platform-roles"] });
              await qc.invalidateQueries({ queryKey: ["/api/impersonate/current"] });
              onApplied();
            } catch (e) { setError((e as Error).message); void query.refetch(); }
            finally { setBusy(false); }
          }}>{es ? "Aplicar consolidación revisada" : "Apply reviewed consolidation"}</Button>
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
