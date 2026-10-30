import { useEffect, useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

export function ReservationSummaryDownload({ quoteId, lang }: { quoteId: string; lang: "es" | "en" }) {
  const { user, sessionData } = useAuth();
  const actor = sessionData?.isImpersonated ? sessionData.operatorAccess : user;
  const context = JSON.stringify([quoteId, lang, user?.id, actor?.activePlatformRole, actor?.effectivePermissions, sessionData?.isImpersonated]);
  const active = useRef<AbortController | null>(null);
  const latest = useRef(context); latest.current = context;
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  useEffect(() => {
    active.current?.abort(); active.current = null; setBusy(false); setError(false);
    return () => { active.current?.abort(); active.current = null; };
  }, [context]);
  const download = async () => {
    if (active.current) return;
    const controller = new AbortController(), started = context;
    active.current = controller; setBusy(true); setError(false);
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 60_000);
    try {
      const response = await fetch(`/api/admin/quotes/${encodeURIComponent(quoteId)}/summary.pdf?language=${lang}`,
        { credentials: "include", cache: "no-store", signal: controller.signal });
      if (!response.ok || !response.headers.get("Content-Type")?.includes("application/pdf")) throw new Error("Unavailable");
      const blob = await response.blob();
      if (controller.signal.aborted || latest.current !== started) return;
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || `Summary_${quoteId.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if ((!controller.signal.aborted || timedOut) && latest.current === started) setError(true);
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  };
  return <div className="max-w-full space-y-1">
    <Button onClick={() => void download()} disabled={busy} aria-busy={busy} size="sm"
      className="h-auto min-h-9 max-w-full whitespace-normal text-left" data-testid="button-download-summary">
      {busy ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" /> : <Download className="mr-2 h-4 w-4 shrink-0" />}
      {busy ? (lang === "es" ? "Preparando PDF…" : "Preparing PDF…")
        : (lang === "es" ? "Descargar resumen PDF" : "Download summary PDF")}
    </Button>
    {error && <p role="alert" className="max-w-xs text-sm text-destructive">{lang === "es"
      ? "No se pudo descargar el resumen. Vuelve a pulsar para reintentar."
      : "Could not download the summary. Click again to retry."}</p>}
  </div>;
}
