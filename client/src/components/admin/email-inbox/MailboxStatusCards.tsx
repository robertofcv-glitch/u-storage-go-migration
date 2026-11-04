import type { MailboxStatus } from "./types";
import { dateLabel } from "./types";
import { AtSign, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";

export function MailboxStatusCards({ status, es, locale }: { status: MailboxStatus; es: boolean; locale: string }) {
  const sharedStatus = status as MailboxStatus & { shared?: boolean; storeReady?: boolean };
  return <div className="grid min-w-0 grid-cols-1 gap-3 break-words sm:grid-cols-2 xl:grid-cols-4 [&>div]:min-w-0">
    <div className="rounded-xl border bg-card p-3.5">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Buzón" : "Mailbox"}</span><AtSign className="h-4 w-4 text-primary" /></div>
      <p className="mt-2 truncate text-sm font-semibold">{status.senderName} · {status.from || status.approvedAddress}</p>
      <p className="truncate text-xs text-muted-foreground">{es ? "Responder a" : "Reply-To"}: {status.replyTo || "—"}</p>
    </div>
    <div className="rounded-xl border bg-card p-3.5">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Preparación" : "Readiness"}</span><ShieldCheck className="h-4 w-4 text-primary" /></div>
      <p className="mt-2 text-sm font-semibold">{es ? `Lectura ${status.readReady && status.readEnabled ? "activa" : "pausada"} · envío ${status.sendReady && status.sendEnabled ? "disponible para intentar" : "pausado"}` : `Read ${status.readReady && status.readEnabled ? "on" : "paused"} · send ${status.sendReady && status.sendEnabled ? "available to attempt" : "paused"}`}</p>
      <p className="text-xs text-muted-foreground">{es ? "Entorno de vista" : "Viewing environment"}: {status.environment} · {status.identityVerified ? (es ? "Identidad verificada" : "Identity verified") : (es ? "Identidad pendiente" : "Identity unverified")}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">{es ? "La preparación no verifica el alcance general de destinatarios." : "Readiness does not verify general recipient scope."}</p>
    </div>
    <div className="rounded-xl border bg-card p-3.5">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Prueba controlada" : "Controlled round-trip"}</span><Clock3 className="h-4 w-4 text-primary" /></div>
      <p className="mt-2 truncate text-sm font-semibold">{status.controlledRecipient || (es ? "Sin destinatario controlado" : "No controlled recipient")}</p>
      <p className="text-xs text-muted-foreground">{status.generalReleaseApproved
        ? (es ? "Recepción externa confirmada por propietario; liberación aprobada" : "Owner confirmed external receipt; release approved")
        : status.roundTripVerified
          ? (es ? "Ida y vuelta registrada; recepción externa por confirmar" : "Round-trip recorded; external receipt still needs confirmation")
          : (es ? "Prueba aún no registrada" : "Round-trip not recorded")}</p>
    </div>
    <div className="rounded-xl border bg-card p-3.5">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{es ? "Última sincronización" : "Last sync"}</span><RefreshCw className="h-4 w-4 text-primary" /></div>
      <p className="mt-2 text-sm font-semibold">{status.lastSyncedAt ? dateLabel(status.lastSyncedAt, locale, true) : (es ? "Aún no sincronizado" : "Not synced yet")}</p>
      <p className="text-xs text-muted-foreground">{inboxReadinessExplanation(status.reason, es)}</p>
      {status.syncError && <p className="text-xs text-muted-foreground">{es ? "Código de sincronización" : "Synchronization code"}: {status.syncError}</p>}
      {status.retryAt && <p className="text-xs text-muted-foreground">{es ? "Reintento" : "Retry"}: {dateLabel(status.retryAt, locale, true)}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{es ? "Corte" : "Cutoff"}: {status.cutoff ? dateLabel(status.cutoff, locale, true) : "—"} · {es ? "Etiqueta" : "Label"}: {status.labelId || "—"}</p>
    </div>
    <div className="rounded-xl border border-primary/15 bg-primary/[.035] p-3.5 sm:col-span-2 xl:col-span-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{sharedStatus.shared ? (es ? "Estado compartido de tickets" : "Shared ticket state") : (es ? "Bandeja de producción" : "Production inbox")}</span>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${sharedStatus.storeReady ? "border-emerald-700/20 bg-emerald-700/[.06] text-emerald-800" : "border-amber-700/20 bg-amber-700/[.06] text-amber-900"}`}>
          {status.reason === "production_only_paused" ? (es ? "Vista previa inactiva" : "Preview inactive") : status.reason === "prelaunch_paused" ? (es ? "Solo desarrollo · correo inactivo" : "Development only · email inactive") : sharedStatus.storeReady ? (es ? "Comprobaciones de almacén correctas" : "Store checks passed") : (es ? "Pendiente de confirmar" : "Not confirmed")}
        </span>
      </div>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{status.reason === "prelaunch_paused"
        ? (es ? "Antes del lanzamiento, los tickets usan almacenamiento de desarrollo en Replit. Gmail permanece inactivo. El almacén compartido de producción requiere revisión cuando exista." : "Before launch, tickets use Replit development storage. Gmail remains inactive. Shared production storage requires review once it exists.")
        : sharedStatus.shared
        ? (es ? "La bandeja usa la intención de compartir el estado de tickets entre desarrollo y producción. Esto no activa ni confirma la conexión de Gmail." : "The inbox is intended to share ticket state between development and production. This does not activate or confirm the Gmail connection.")
        : (es ? "Los tickets se guardan únicamente en la base de producción administrada por Replit. La vista previa permanece inactiva. Las aprobaciones de lectura y envío son independientes." : "Tickets are stored only in the Replit-managed production database. Preview remains inactive. Reading and sending require separate approvals.")}</p>
    </div>
  </div>;
}
