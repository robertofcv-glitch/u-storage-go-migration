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
  return <section className="my-6 overflow-hidden rounded-[26px] border border-[#D9D0DF] bg-[#FFFDFB] shadow-[0_20px_58px_rgba(78,32,105,0.12)]" data-testid="submitted-storage">
    <div className="border-b border-[#E8E0EB] bg-[#F4EFF7] px-6 py-7 sm:px-9 sm:py-9">
      <p className="m-0 text-xs font-bold uppercase tracking-[0.17em] text-[#4E2069]">
        {isSpanish ? "Solicitud enviada" : "Request sent"}
      </p>
      <h1 className="mb-0 mt-3 max-w-3xl text-[clamp(1.9rem,4.5vw,3rem)] font-semibold leading-[1.08] tracking-[-0.04em] text-[#24152E]">
        {isSpanish
          ? "Enviamos tu solicitud de cotización de mudanza."
          : "Your moving quote request has been sent."}
      </h1>
      <p className="mb-0 mt-4 max-w-2xl text-base leading-7 text-[#51445A]">
        {isSpanish
          ? "Nuestro equipo se pondrá en contacto contigo. Ahora, no olvides reservar tu bodega en U-Storage."
          : "Our team will contact you. Now, don’t forget to reserve your storage unit with U-Storage."}
      </p>
    </div>
    <div className="space-y-4 px-6 py-6 sm:px-9 sm:py-8">
      <div>
        <h2 className="m-0 text-lg font-semibold text-[#24152E]">{isSpanish ? "Bodega seleccionada" : "Selected storage unit"}</h2>
        <p className="mb-0 mt-2 text-sm leading-6 text-[#51445A]">{isSpanish
          ? "Continúa en el sitio web de U-Storage para completar tu reserva."
          : "Continue on the U-Storage website to complete your reservation."}</p>
        {summary && <p className="mb-0 mt-2 text-lg font-semibold leading-7 text-[#4E2069]" data-testid="selected-storage-details">
          {summary.branchName} · {finiteQuantity(summary.unit?.usableSizeM2) !== null ? `${formatQuantity(summary.unit?.usableSizeM2, isSpanish ? "es" : "en")} m² · ` : ""}{summary.code}
        </p>}
      </div>
      {summary?.eligible && <Button className="min-h-12 w-full rounded-xl bg-[#FF6C00] text-[#24152E] hover:bg-[#F46100] sm:w-auto sm:min-w-64" disabled={busy} data-testid="button-storage-reserve" onClick={async () => {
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
      <p className="m-0 text-sm leading-6 text-[#6D6075]">{isSpanish
        ? "La solicitud de mudanza se envió y nuestro equipo te contactará. La bodega es una preferencia, no una reserva ni disponibilidad garantizada. Reservar en U-Storage es opcional y separado; ninguna de las dos operaciones confirma tu mudanza."
        : "Your moving request was sent and our team will contact you. The unit is a preference, not a reservation or guaranteed availability. Reserving at U-Storage is optional and separate; neither step confirms your move."}</p>
    </div>
    {!summary && !error && <p role="status">{isSpanish ? "Consultando bodega…" : "Loading storage…"}</p>}
    {error && <div role="alert"><p>{error}</p>{!summary && <Button variant="outline" disabled={busy} onClick={load}>{isSpanish ? "Intentar de nuevo" : "Retry"}</Button>}</div>}
  </section>;
}
