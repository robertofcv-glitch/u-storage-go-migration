import type { MailboxStatus } from "./types";
import { CheckCircle2, Clock3 } from "lucide-react";
import { inboxReadinessExplanation } from "@shared/emailInboxReadiness";

export function MailboxStatusCards({ status, es }: { status: MailboxStatus; es: boolean; locale?: string }) {
  const ready = status.readReady && status.readEnabled;
  return <div className="flex min-w-0 flex-wrap items-start gap-3 rounded-xl border bg-card px-3 py-3">
    {ready ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" /> : <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />}
    <div className="min-w-0">
      <p className="text-sm font-semibold">{status.reason === "production_only_paused" ? (es ? "Vista previa inactiva" : "Preview is inactive") : ready ? (es ? "Buzón disponible para revisar" : "Inbox ready to review") : (es ? "Lectura del buzón pausada" : "Inbox reading is paused")}</p>
      <p className="mt-0.5 break-words text-xs text-muted-foreground">{inboxReadinessExplanation(status.reason, es)}</p>
    </div>
    <span className="ml-auto min-w-0 whitespace-normal text-left text-xs text-muted-foreground">{status.sendReady && status.sendEnabled ? (es ? "Envío disponible para intentar" : "Sending available to attempt") : (es ? "Envío pausado" : "Sending paused")}</span>
  </div>;
}
