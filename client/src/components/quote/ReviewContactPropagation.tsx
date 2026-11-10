import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Check, RefreshCw, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Lang = "es" | "en";
type Contact = { contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null };
type RecordRef = { id: string; quoteNumber?: string | null; stage: string };
type Preview = {
  token: string;
  customer: { id: string; name: string };
  affected: RecordRef[];
  protected: Array<RecordRef & { reason: string }>;
  before?: Contact;
  after?: Contact;
};

export function ReviewContactPropagation({ quoteId, contact, lang, editable, onPendingChange, compact = false }: {
  quoteId: string; contact: Contact; lang: Lang; editable: boolean; onPendingChange?: (pending: boolean) => void; compact?: boolean;
}) {
  const es = lang === "es";
  const tr = (spanish: string, english: string) => es ? spanish : english;
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState({ name: contact.contactName || "", email: contact.contactEmail || "", phone: contact.contactPhone || "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState("");
  const onPendingChangeRef = useRef(onPendingChange);
  onPendingChangeRef.current = onPendingChange;

  useEffect(() => {
    setDraft({ name: contact.contactName || "", email: contact.contactEmail || "", phone: contact.contactPhone || "" });
    setPreview(null);
    setNotice("");
  }, [quoteId, contact.contactName, contact.contactEmail, contact.contactPhone]);

  const payload = () => ({ contactName: draft.name.trim(), contactEmail: draft.email.trim(), contactPhone: draft.phone.trim() });
  const request = async (path: "preview" | "save", body: Record<string, unknown>) => {
    const response = await fetch(`/api/admin/quotes/${quoteId}/review-contact/${path}`, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(result?.message || (es ? "No se pudo actualizar el contacto." : "Could not update contact.")), { status: response.status });
    return result;
  };
  const makePreview = useMutation({
    mutationFn: () => request("preview", payload()) as Promise<Preview>,
    onSuccess: result => { setPreview(result); setNotice(""); },
  });
  const save = useMutation({
    mutationFn: () => {
      if (!preview?.token) throw new Error(tr("Vuelve a generar la vista previa antes de guardar.", "Generate a fresh preview before saving."));
      return request("save", { ...payload(), token: preview.token });
    },
    onSuccess: async () => {
      setPreview(null);
      setNotice(tr("Contacto actualizado. Las ofertas preparadas y sus destinatarios congelados no se modifican.", "Contact updated. Prepared offers and their frozen recipients are unchanged."));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
      ]);
    },
    onError: async error => {
      if ((error as Error & { status?: number }).status === 409) {
        setPreview(null);
        await makePreview.mutateAsync().catch(() => undefined);
      }
    },
  });
  const changed = draft.name !== (contact.contactName || "") || draft.email !== (contact.contactEmail || "") || draft.phone !== (contact.contactPhone || "");
  useEffect(() => { onPendingChangeRef.current?.(changed); }, [changed, quoteId]);
  const busy = makePreview.isPending || save.isPending;
  const error = save.error || makePreview.error;

  return <section className={`min-w-0 rounded-xl border border-[#d9d0df] bg-[#fffdfa] ${compact ? "p-3" : "p-4"}`} aria-label={tr("Cliente", "Customer")} data-testid="review-contact-propagation">
    {!compact && <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3"><span className="rounded-lg bg-[#f7f1f8] p-2 text-[#4e2069]"><UserRound className="h-4 w-4" /></span>
        <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#ff6c00]">{tr("01 · Cliente", "01 · Customer")}</p>
          <h3 className="mt-0.5 font-semibold text-[#24152e]">{tr("Contacto comercial", "Commercial contact")}</h3>
          <p className="mt-1 max-w-2xl text-xs text-[#6d6075]">{tr("Vista previa de cotizaciones abiertas vinculadas a la misma identidad. El acceso y correo de autenticación no se modifican.", "Preview open quotes linked to this same customer identity. Sign-in access and authentication email are not changed.")}</p>
        </div>
      </div>
      {!editable && <span className="rounded-full border px-2 py-1 text-xs text-[#6d6075]">{tr("Solo lectura", "Read only")}</span>}
    </div>}
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5"><Label htmlFor={`review-name-${quoteId}`}>{tr("Nombre", "Name")}</Label><Input id={`review-name-${quoteId}`} value={draft.name} disabled={!editable || busy} onChange={event => { setDraft(v => ({ ...v, name: event.target.value })); setPreview(null); setNotice(""); }} /></div>
      <div className="space-y-1.5"><Label htmlFor={`review-email-${quoteId}`}>{tr("Correo de contacto", "Contact email")}</Label><Input id={`review-email-${quoteId}`} type="email" value={draft.email} disabled={!editable || busy} onChange={event => { setDraft(v => ({ ...v, email: event.target.value })); setPreview(null); setNotice(""); }} /></div>
      <div className="space-y-1.5"><Label htmlFor={`review-phone-${quoteId}`}>{tr("Teléfono", "Phone")}</Label><Input id={`review-phone-${quoteId}`} type="tel" value={draft.phone} disabled={!editable || busy} onChange={event => { setDraft(v => ({ ...v, phone: event.target.value })); setPreview(null); setNotice(""); }} /></div>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={!editable || !changed || busy} onClick={() => makePreview.mutate()}>
        {makePreview.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
        {tr("Previsualizar cambios", "Preview changes")}
      </Button>
      {preview && <Button size="sm" disabled={!editable || busy} onClick={() => save.mutate()}>{save.isPending ? tr("Guardando…", "Saving…") : tr("Guardar contacto", "Save contact")}</Button>}
      {notice && <p role="status" className="text-xs text-[#1e6b50]"><Check className="mr-1 inline h-3.5 w-3.5" />{notice}</p>}
    </div>
    <p className="mt-2 text-xs text-[#6d6075]">{tr("Antes de guardar, revisa el contacto y las cotizaciones vinculadas que se actualizarán. La vista previa no guarda cambios.", "Before saving, review the contact and linked quotes that will be updated. Previewing does not save changes.")}</p>
    {preview && <div className="mt-4 grid gap-3 lg:grid-cols-2">
      <div className="rounded-lg border border-[#c8dfd1] bg-[#f3f8f4] p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-[#355b43]">{tr("Se actualizarán", "Will be updated")} · {preview.affected.length}</p>
        {preview.affected.length ? <ul className="mt-2 divide-y divide-[#dce9df]">{preview.affected.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="font-medium">{row.quoteNumber || row.id}</span><span className="text-xs text-[#52715d]">{row.stage.replaceAll("_", " ")}</span></li>)}</ul> : <p className="mt-2 text-sm">{tr("No hay otras cotizaciones abiertas vinculadas.", "No other linked open quotes.")}</p>}
      </div>
      <div className="rounded-lg border border-[#ead8bf] bg-[#fffaf1] p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-[#745321]">{tr("Protegidas · sin cambios", "Protected · unchanged")} · {preview.protected.length}</p>
        {preview.protected.length ? <ul className="mt-2 divide-y divide-[#efe2cc]">{preview.protected.map(row => <li key={row.id} className="py-2 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{row.quoteNumber || row.id}</span><span className="text-xs">{row.stage.replaceAll("_", " ")}</span></div><p className="mt-1 text-xs text-[#745321]">{row.reason}</p></li>)}</ul> : <p className="mt-2 text-sm">{tr("Ninguna", "None")}</p>}
      </div>
      <div className="grid gap-2 rounded-lg border border-[#d9d0df] bg-white p-3 sm:grid-cols-2 lg:col-span-2">
        {[{ title: tr("Contacto actual", "Current contact"), value: preview.before }, { title: tr("Después de guardar", "After saving"), value: preview.after }].map(item => <div key={item.title} className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#6d6075]">{item.title}</p>
          <p className="mt-1 break-words text-sm font-medium text-[#24152e]">{item.value?.contactName || "—"}</p>
          <p className="break-all text-xs text-[#6d6075]">{item.value?.contactEmail || "—"} · {item.value?.contactPhone || "—"}</p>
        </div>)}
      </div>
      <p className="text-xs text-[#6d6075] lg:col-span-2">{tr("El guardado aplica solo a la identidad vinculada y a registros elegibles; no fusiona identidades por correo o teléfono.", "Saving applies only to the linked identity and eligible records; identities are never merged by email or phone.")}</p>
    </div>}
    {error && <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-[#8e352c]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{(error as Error).message} {(error as Error & { status?: number }).status === 409 ? tr("La información cambió; genera una vista previa nueva.", "The records changed; generate a fresh preview.") : ""}</p>}
  </section>;
}
