import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Check, RefreshCw, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CommercialFieldError } from "./CommercialActionGuidance";

type Lang = "es" | "en";
type Contact = { contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null };
type RecordRef = { id: string; quoteNumber?: string | null; stage: string };
type Preview = {
  token: string;
  expiresAt: number;
  customer: { id: string; name: string };
  affected: RecordRef[];
  protected: Array<RecordRef & { reason: string }>;
  before?: Contact;
  after?: Contact;
};

export function ReviewContactPropagation(props: {
  quoteId: string; contact: Contact; lang: Lang; editable: boolean; onPendingChange?: (pending: boolean) => void; compact?: boolean;
}) {
  return <ContactEditor key={props.quoteId} {...props} />;
}
function ContactEditor({ quoteId, contact, lang, editable, onPendingChange, compact = false }: {
  quoteId: string; contact: Contact; lang: Lang; editable: boolean; onPendingChange?: (pending: boolean) => void; compact?: boolean;
}) {
  const es = lang === "es";
  const tr = (spanish: string, english: string) => es ? spanish : english;
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState({ name: contact.contactName || "", email: contact.contactEmail || "", phone: contact.contactPhone || "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [savedContact, setSavedContact] = useState(contact);
  const requestVersion = useRef(0);
  const onPendingChangeRef = useRef(onPendingChange);
  onPendingChangeRef.current = onPendingChange;

  useEffect(() => {
    setDraft({ name: contact.contactName || "", email: contact.contactEmail || "", phone: contact.contactPhone || "" });
    setPreview(null);
    setNotice("");
    setFields({});
    setSavedContact(contact);
    ++requestVersion.current;
  }, [quoteId, contact.contactName, contact.contactEmail, contact.contactPhone]);

  const payload = () => ({ contactName: draft.name.trim(), contactEmail: draft.email.trim(), contactPhone: draft.phone.trim() });
  const request = async (path: "preview" | "save", body: Record<string, unknown>) => {
    const uncertainResult = () => new Error(path === "save"
      ? tr("No fue posible confirmar si se guardó. Tus cambios se conservan; verifica los datos actuales antes de reintentar.", "Could not confirm whether the changes were saved. Your edits are preserved; check the current data before retrying.")
      : tr("No se pudo revisar el impacto. No se guardó nada y tus cambios se conservan. Reintenta la revisión.", "Could not review the impact. Nothing was saved and your edits are preserved. Retry the review."));
    let response: Response;
    try {
      response = await fetch(`/api/admin/quotes/${quoteId}/review-contact/${path}`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
    } catch { throw uncertainResult(); }
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      const message = response.status === 400
        ? tr("Revisa los datos indicados. No se guardó nada.", "Check the indicated values. Nothing was saved.")
        : response.status === 409
        ? tr("La revisión venció, los registros cambiaron o hay otra identidad con estos datos. No se guardó nada. Revisa el impacto de nuevo; si continúa, solicita resolver el conflicto.", "The review expired, records changed, or another identity uses these details. Nothing was saved. Review the impact again; if it continues, request conflict resolution.")
        : response.status === 401 || response.status === 403
        ? tr("No tienes autorización vigente. No se guardó nada. Verifica tu acceso antes de reintentar.", "Your authorization is not current. Nothing was saved. Check your access before retrying.")
        : tr("El servicio de contacto no está disponible. No se guardó nada y tus cambios se conservan. Vuelve a revisar los cambios para reintentar.", "The contact service is unavailable. Nothing was saved and your edits are preserved. Review the changes again to retry.");
      throw Object.assign(new Error(message), { status: response.status, fields: result?.fields, supportReference: result?.supportReference });
    }
    if (!result || (path === "preview" && (typeof result.token !== "string" || !result.token || !Number.isFinite(result.expiresAt) || !Array.isArray(result.affected) || !Array.isArray(result.protected)))) throw uncertainResult();
    return result;
  };
  const makePreview = useMutation({
    mutationFn: async () => {
      const version = requestVersion.current;
      const result = await request("preview", payload()) as Preview;
      return { result, version };
    },
    onSuccess: ({ result, version }) => { if (version === requestVersion.current) { setPreview(result); setNotice(""); } },
    onError: error => mapFields(error),
  });
  const save = useMutation({
    mutationFn: () => {
      if (!preview?.token) throw new Error(tr("Vuelve a generar la vista previa antes de guardar.", "Generate a fresh preview before saving."));
      return request("save", { ...payload(), token: preview.token, expiresAt: preview.expiresAt });
    },
    onSuccess: async () => {
      setPreview(null);
      setSavedContact(payload());
      setNotice(tr("Contacto actualizado. Las ofertas preparadas y sus destinatarios congelados no se modifican.", "Contact updated. Prepared offers and their frozen recipients are unchanged."));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/final-review`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/activity-log`] }),
      ]);
    },
    onError: async error => {
      mapFields(error);
      if ((error as Error & { status?: number }).status === 409) {
        setPreview(null);
      }
    },
  });
  const changed = draft.name.trim() !== (savedContact.contactName || "").trim() || draft.email.trim() !== (savedContact.contactEmail || "").trim() || draft.phone.trim() !== (savedContact.contactPhone || "").trim();
  useEffect(() => { onPendingChangeRef.current?.(changed); }, [changed, quoteId]);
  const busy = makePreview.isPending || save.isPending;
  const error = save.error || makePreview.error;
  const protectedReason = (reason: string) => {
    const labels: Record<string, [string, string]> = {
      "Conflicting durable customer links": ["Vínculos de cliente en conflicto.", "Conflicting customer links."],
      "Closed lifecycle record": ["Registro cerrado.", "Closed lifecycle record."],
      "Discarded draft": ["Borrador descartado.", "Discarded draft."],
      "Protected financial or operational evidence": ["Evidencia financiera u operativa protegida.", "Protected financial or operational evidence."],
      "Unresolved provider delivery": ["Envío del proveedor sin resolver.", "Unresolved provider delivery."],
    };
    return labels[reason] ? tr(...labels[reason]) : tr("Registro protegido; sin cambios.", "Protected record; unchanged.");
  };
  const fieldMessage = (field: string) => field === "name"
    ? tr("Escribe un nombre de 1 a 300 caracteres.", "Enter a name of 1–300 characters.")
    : field === "email" ? tr("Escribe un correo válido.", "Enter a valid email.")
    : tr("Escribe un teléfono de 10 a 15 dígitos.", "Enter a phone with 10–15 digits.");
  function mapFields(error: unknown) {
    const names: Record<string, string> = { contactName: "name", contactEmail: "email", contactPhone: "phone" };
    const invalid = ((error as { fields?: string[] }).fields || []).map(field => names[field]).filter(Boolean);
    if (!invalid.length) return;
    setFields(Object.fromEntries(invalid.map(field => [field, fieldMessage(field)])));
    document.getElementById(`review-${invalid[0]}-${quoteId}`)?.focus();
  }
  const edit = (field: "name" | "email" | "phone", value: string) => {
    ++requestVersion.current;
    setDraft(current => ({ ...current, [field]: value }));
    setPreview(null); setNotice(""); setFields(current => ({ ...current, [field]: "" }));
    makePreview.reset(); save.reset();
  };
  const reviewChanges = () => {
    makePreview.reset(); save.reset(); setPreview(null); setNotice("");
    const invalid: Record<string, string> = {};
    if (!draft.name.trim() || draft.name.trim().length > 300) invalid.name = fieldMessage("name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) invalid.email = fieldMessage("email");
    if (!/^\+?[\d ().-]+$/.test(draft.phone.trim()) || !/^\d{10,15}$/.test(draft.phone.replace(/\D/g, ""))) invalid.phone = fieldMessage("phone");
    setFields(invalid);
    const first = Object.keys(invalid)[0];
    if (first) { document.getElementById(`review-${first}-${quoteId}`)?.focus(); return; }
    makePreview.mutate();
  };
  useEffect(() => {
    if (!preview) return;
    const timer = setTimeout(() => { setPreview(null); setNotice(tr("La revisión venció. Revisa los cambios de nuevo; no se guardó nada.", "The review expired. Review the changes again; nothing was saved.")); }, Math.max(0, preview.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [preview, lang]);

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
      {(["name", "email", "phone"] as const).map(field => <div key={field} className="space-y-1.5">
        <Label htmlFor={`review-${field}-${quoteId}`}>{field === "name" ? tr("Nombre", "Name") : field === "email" ? tr("Correo de contacto", "Contact email") : tr("Teléfono", "Phone")}</Label>
        <Input id={`review-${field}-${quoteId}`} type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
          value={draft[field]} disabled={!editable || busy} aria-invalid={!!fields[field]}
          aria-describedby={fields[field] ? `review-${field}-${quoteId}-error` : undefined} onChange={event => edit(field, event.target.value)} />
        <CommercialFieldError id={`review-${field}-${quoteId}-error`} message={fields[field] ? fieldMessage(field) : undefined} />
      </div>)}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" aria-describedby={`contact-state-${quoteId}`} disabled={!editable || !changed || busy} onClick={reviewChanges}>
        {makePreview.isPending ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
        {tr("Revisar cambios", "Review changes")}
      </Button>
      {preview && <Button size="sm" disabled={!editable || busy} onClick={() => { save.reset(); makePreview.reset(); save.mutate(); }}>{save.isPending ? tr("Guardando…", "Saving…") : tr("Actualizar datos", "Update details")}</Button>}
      {notice && <p role="status" className="text-xs text-[#1e6b50]"><Check className="mr-1 inline h-3.5 w-3.5" />{notice}</p>}
    </div>
    <p id={`contact-state-${quoteId}`} role="status" className="mt-2 text-sm text-[#6d6075]">{!editable ? tr("Solo lectura. Verifica permisos y etapa.", "Read only. Check permissions and stage.")
      : busy ? tr("Operación pendiente. Espera el resultado.", "Operation pending. Wait for the result.")
      : !changed ? tr("Datos guardados · sin cambios pendientes.", "Saved details · no pending changes.")
      : preview ? tr("Impacto revisado. Actualizar datos guarda los cambios.", "Impact reviewed. Update details saves the changes.")
      : tr("Cambios sin guardar. Revisa el impacto antes de actualizar.", "Unsaved changes. Review the impact before updating.")}</p>
    <p className="mt-2 text-xs text-[#6d6075]">{tr("Antes de guardar, revisa el contacto y las cotizaciones vinculadas que se actualizarán. La vista previa no guarda cambios.", "Before saving, review the contact and linked quotes that will be updated. Previewing does not save changes.")}</p>
    {preview && <div className="mt-4 grid gap-3 lg:grid-cols-2">
      <div className="rounded-lg border border-[#c8dfd1] bg-[#f3f8f4] p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-[#355b43]">{tr("Se actualizarán", "Will be updated")} · {preview.affected.length}</p>
        {preview.affected.length ? <ul className="mt-2 divide-y divide-[#dce9df]">{preview.affected.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="font-medium">{row.quoteNumber || row.id}</span><span className="text-xs text-[#52715d]">{row.stage.replaceAll("_", " ")}</span></li>)}</ul> : <p className="mt-2 text-sm">{tr("No hay otras cotizaciones abiertas vinculadas.", "No other linked open quotes.")}</p>}
      </div>
      <div className="rounded-lg border border-[#ead8bf] bg-[#fffaf1] p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-[#745321]">{tr("Protegidas · sin cambios", "Protected · unchanged")} · {preview.protected.length}</p>
         {preview.protected.length ? <ul className="mt-2 divide-y divide-[#efe2cc]">{preview.protected.map(row => <li key={row.id} className="py-2 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{row.quoteNumber || row.id}</span><span className="text-xs">{row.stage.replaceAll("_", " ")}</span></div><p className="mt-1 text-xs text-[#745321]">{protectedReason(row.reason)}</p></li>)}</ul> : <p className="mt-2 text-sm">{tr("Ninguna", "None")}</p>}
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
    {error && <p role="alert" className="mt-3 flex items-start gap-2 text-sm text-[#8e352c]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{(error as Error).message} {(error as Error & { supportReference?: string }).supportReference && <span className="block text-xs">{tr("Referencia", "Reference")}: {(error as Error & { supportReference?: string }).supportReference}</span>}</span></p>}
  </section>;
}
