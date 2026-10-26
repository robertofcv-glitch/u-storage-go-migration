import { useState } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function MembershipStatusControl({ status, owner, pending, es, onChange }: {
  status: string;
  owner: boolean;
  pending: boolean;
  es: boolean;
  onChange: (next: "active" | "suspended") => void;
}) {
  const [nextStatus, setNextStatus] = useState<"active" | "suspended" | null>(null);
  if (owner) return <span className="flex max-w-xs flex-col items-start gap-1"><Badge variant="outline">{es ? "Propietario · protegido" : "Owner · protected"}</Badge><span className="text-xs text-muted-foreground">{es ? "La propiedad no se puede suspender ni transferir desde la gestión de membresías." : "Ownership cannot be suspended or transferred from membership management."}</span></span>;
  if (status === "invited") return <Badge variant="secondary">{es ? "Invitación pendiente" : "Invitation pending"}</Badge>;
  if (!["active", "suspended"].includes(status)) return <Badge variant="outline">{status || "—"} · {es ? "solo lectura" : "read-only"}</Badge>;
  return <>
    <Button type="button" size="sm" variant={status === "suspended" ? "outline" : "secondary"} disabled={pending} onClick={() => setNextStatus(status === "active" ? "suspended" : "active")}>
      {status === "active" ? (es ? "Suspender acceso" : "Suspend access") : (es ? "Reactivar acceso" : "Reactivate access")}
    </Button>
    <AlertDialog open={nextStatus !== null} onOpenChange={open => { if (!open && !pending) setNextStatus(null); }}>
      <AlertDialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto [overflow-wrap:anywhere]">
        <AlertDialogHeader>
          <AlertDialogTitle>{nextStatus === "suspended" ? (es ? "¿Suspender esta membresía?" : "Suspend this membership?") : (es ? "¿Reactivar esta membresía?" : "Reactivate this membership?")}</AlertDialogTitle>
          <AlertDialogDescription>{nextStatus === "suspended"
            ? (es ? "Se detendrá el acceso de esta persona a esta empresa. La cuenta, otras membresías y los datos se conservan. Esto no suspende la cuenta ni la empresa." : "This person will lose access to this company. Their account, other memberships, and data are preserved. This does not suspend the account or company.")
            : (es ? "Se restaurará el acceso de esta persona a esta empresa. El estado de su cuenta y sus otras membresías no cambiarán." : "This person will regain access to this company. Their account and other memberships are unchanged.")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{es ? "Cancelar" : "Cancel"}</AlertDialogCancel>
          <Button type="button" disabled={pending || !nextStatus} onClick={() => { if (nextStatus) onChange(nextStatus); setNextStatus(null); }}>
            {pending ? (es ? "Guardando…" : "Saving…") : nextStatus === "suspended" ? (es ? "Confirmar suspensión" : "Confirm suspension") : (es ? "Confirmar reactivación" : "Confirm reactivation")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
