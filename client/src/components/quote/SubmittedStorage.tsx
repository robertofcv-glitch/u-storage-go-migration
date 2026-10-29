import { quoteBrowserSession as sessionStorage } from "@/lib/quoteBrowserSession";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useClientFetch } from "@/components/client/ClientWorkspace";
import { formatQuantity, finiteQuantity } from "@shared/numberPresentation";

type Summary = { eligible: boolean; branchName?: string; code?: string; unit?: { usableSizeM2?: number } };

/** Only mounted on successful receipts; no draft state or arbitrary branch/unit inputs. */
export function SubmittedStorage({ reference, assistedQuoteId, isSpanish }: {
  reference: string; assistedQuoteId?: string; isSpanish: boolean;
}) {
  const fetch = useClientFetch();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const receipt = sessionStorage.getItem(`quote_storage_receipt_${reference}`);
  const endpoint = assistedQuoteId
    ? `/api/admin/assisted-quotes/drafts/${encodeURIComponent(assistedQuoteId)}/storage-handoff`
    : "/api/ustorage/reservation-handoff";
  const request = async (open: boolean) => {
    const response = await fetch(endpoint, { method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ receipt, open }) });
    const result = await response.json();
    if (!response.ok) throw new Error("unavailable");
    return result;
  };
  const message = isSpanish
    ? "No pudimos validar la unidad seleccionada. Puede haber cambiado o ya no estar disponible. Tu solicitud de mudanza sigue guardada; intenta de nuevo o contacta a U-Storage. No seleccionamos otra unidad."
    : "We couldn't validate the selected unit. It may have changed or become unavailable. Your moving request is still saved; retry or contact U-Storage. We did not select another unit.";
  const load = async () => {
    setBusy(true); setError("");
    try { setSummary(await request(false)); } catch { setError(message); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let active = true;
    setSummary(null); setError("");
    if (!receipt && !assistedQuoteId) return;
    request(false).then(result => { if (active) setSummary(result); })
      .catch(() => { if (active) setError(message); });
    return () => { active = false; };
  }, [reference, assistedQuoteId, receipt, fetch]);
  if (!receipt && !assistedQuoteId || summary?.eligible === false) return null;
  return <section className="my-5 space-y-3 rounded-2xl border border-[#D9D0DF] bg-white p-6" data-testid="submitted-storage">
    <h2 className="text-xl font-semibold">{isSpanish ? "Tu bodega seleccionada" : "Your selected storage unit"}</h2>
    {summary && <p>{summary.branchName} · {finiteQuantity(summary.unit?.usableSizeM2) !== null ? `${formatQuantity(summary.unit?.usableSizeM2, isSpanish ? "es" : "en")} m² · ` : ""}{summary.code}</p>}
    <p className="text-sm">{isSpanish
      ? "Tu solicitud de mudanza está guardada. La bodega es una preferencia, no una reserva ni disponibilidad garantizada. Reservar en U-Storage es opcional y separado; ninguna de las dos operaciones confirma tu mudanza."
      : "Your moving request is saved. The unit is a preference, not a reservation or guaranteed availability. Reserving at U-Storage is optional and separate; neither step confirms your move."}</p>
    {summary?.eligible && <Button disabled={busy} data-testid="button-storage-reserve" onClick={async () => {
      if (pending.current) return;
      const tab = window.open("about:blank", "_blank");
      if (!tab) { setError(isSpanish ? "Permite las ventanas emergentes e intenta de nuevo. Tu solicitud está guardada." : "Allow pop-ups and retry. Your request is saved."); return; }
      tab.opener = null;
      tab.document.body.textContent = isSpanish ? "Validando disponibilidad…" : "Checking availability…";
      pending.current = true; setBusy(true); setError("");
      try {
        const result = await request(true);
        const url = new URL(result.reservationUrl);
        if (url.protocol !== "https:" || !/^(www\.)?u-storage\.com\.mx$/i.test(url.hostname) ||
            url.username || url.password || url.searchParams.get("code") !== summary.code) throw new Error("unsafe");
        tab.location.replace(url.toString());
      } catch { tab.close(); setError(message); }
      finally { pending.current = false; setBusy(false); }
    }}>{isSpanish ? "Reservar bodega en U-Storage" : "Reserve storage at U-Storage"}</Button>}
    {!summary && !error && <p role="status">{isSpanish ? "Consultando bodega…" : "Loading storage…"}</p>}
    {error && <div role="alert"><p>{error}</p>{!summary && <Button variant="outline" disabled={busy} onClick={load}>{isSpanish ? "Intentar de nuevo" : "Retry"}</Button>}</div>}
  </section>;
}
