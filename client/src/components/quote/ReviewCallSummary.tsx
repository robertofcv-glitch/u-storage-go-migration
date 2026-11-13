import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CommercialActionGuidance, CommercialFieldError } from "./CommercialActionGuidance";

type Summary = { activityId: string; text: string; actorName?: string | null; recordedAt?: string };
type Review = { quoteReviewVersion: number; contactOutcome?: string; callSummary?: Summary | null; readOnly?: boolean; availability?: string };
type SaveBody = { key: string; text: string; expectedReviewVersion: number; expectedCallId: string | null };

/** Remount on opportunity changes: a draft and retry key must never cross quotes. */
export function ReviewCallSummary(props: { quoteId: string; lang: "es" | "en"; editable: boolean }) {
  return <CallSummary key={props.quoteId} {...props} />;
}
function CallSummary({ quoteId, lang, editable }: { quoteId: string; lang: "es" | "en"; editable: boolean }) {
  const es = lang === "es";
  const client = useQueryClient();
  const queryKey = [`/api/admin/quotes/${quoteId}/final-review`];
  const review = useQuery<Review>({ queryKey, queryFn: async () => {
    const response = await fetch(queryKey[0], { credentials: "include" });
    if (!response.ok) throw new Error(es ? "No se pudo cargar el comentario." : "Could not load the comment.");
    return response.json();
  } });
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const retry = useRef<SaveBody | null>(null);
  const base = useRef<{ version: number; id: string | null } | null>(null);
  const saved = review.data?.callSummary;
  const savedText = saved ? saved.text : review.data?.contactOutcome || "";
  useEffect(() => {
    if (!review.data || dirty) return;
    setDraft(savedText);
    base.current = { version: review.data.quoteReviewVersion, id: saved?.activityId || null };
  }, [savedText, saved?.activityId, review.data?.quoteReviewVersion, dirty]);
  const save = useMutation({
    mutationFn: async () => {
      if (!base.current) throw new Error(es ? "Vuelve a cargar el comentario." : "Reload the comment.");
      const body = retry.current ||= { key: crypto.randomUUID(), text: draft,
        expectedReviewVersion: base.current.version, expectedCallId: base.current.id };
      const response = await fetch(`${queryKey[0]}/call`, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.message), { status: response.status });
      return result;
    },
    onSuccess: async (result: { callSummary: Summary; quoteReviewVersion: number }) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<Review>(queryKey, current => current ? { ...current, ...result } : result);
      retry.current = null;
      setDirty(false); setConflict(false); setError("");
      await Promise.all(["final-review", "manual-activities", "timeline", "activity-log", "history"].map(path =>
        client.invalidateQueries({ queryKey: [`/api/admin/quotes/${quoteId}/${path}`] })));
    },
    onError: async (problem: Error & { status?: number }) => {
      setError(es ? "No se guardó el comentario. Tu texto se conserva; vuelve a intentarlo." : "The comment was not saved. Your text is preserved; try again.");
      if (problem.status === 409) {
        setConflict(true);
        await review.refetch();
      }
    },
  });
  const allowed = editable && !review.data?.readOnly && !review.data?.availability;
  return <section id="review-call-summary" data-testid="review-call-summary" aria-labelledby={`call-label-${quoteId}`}
    className="min-w-0 space-y-3 rounded-xl border border-[#d9d0df] bg-[#fffdfa] p-4">
    <Label id={`call-label-${quoteId}`} htmlFor={`call-summary-${quoteId}`}>{es ? "Comentario general de llamada" : "General call comment"}</Label>
    <p className="text-xs text-muted-foreground">{es ? "Opcional. No impide preparar ni enviar la cotización." : "Optional. Does not prevent preparing or sending the quote."}</p>
    <p className="text-xs text-[#6d6075]">{es
      ? "Registra toda la información revisada y el seguimiento acordado. Cada guardado conserva el historial; no confirma secciones ni envía mensajes."
      : "Record all reviewed information and agreed follow-up. Each save preserves history; it does not confirm sections or send messages."}</p>
    <Textarea id={`call-summary-${quoteId}`} aria-invalid={dirty && draft.trim().length < 10} aria-describedby={`call-summary-error-${quoteId}`} value={draft} rows={3} maxLength={4000} disabled={!allowed || save.isPending || review.isLoading}
      onChange={event => { setDraft(event.target.value); setDirty(true); retry.current = null; setError(""); }} />
    <CommercialFieldError id={`call-summary-error-${quoteId}`} message={dirty && draft.trim().length < 10 ? (es ? "Escribe al menos 10 caracteres para guardar el comentario." : "Enter at least 10 characters to save the comment.") : undefined} />
    {review.isError && <p role="alert">{es ? "No se pudo cargar el comentario." : "Could not load the comment."}</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {conflict && <div role="alert" className="space-y-2 text-sm">
      <p>{es ? "La revisión cambió. Revisa la evidencia actual antes de volver a guardar tu texto." : "The review changed. Check the current evidence before saving your text again."}</p>
      <p className="whitespace-pre-wrap break-words">{savedText}</p>
      <Button variant="outline" disabled={review.isFetching || review.isError} onClick={() => {
        base.current = { version: review.data!.quoteReviewVersion, id: saved?.activityId || null };
        retry.current = null; setConflict(false); setError("");
      }}>{es ? "Usar versión actual" : "Use current version"}</Button>
    </div>}
    <CommercialActionGuidance lang={lang} blockers={[
      dirty && draft.trim().length < 10 && { message: es ? "El comentario requiere al menos 10 caracteres." : "The comment requires at least 10 characters.", fieldId: `call-summary-${quoteId}` },
      save.isPending && { message: es ? "Guardado pendiente. Espera el resultado." : "Save pending. Wait for the result." },
    ]} />
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" disabled={!allowed || !dirty || draft.trim().length < 10 || save.isPending || conflict || !review.data}
        onClick={() => { setError(""); save.mutate(); }}>{save.isPending ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar comentario" : "Save comment")}</Button>
      <p role="status" className="text-xs text-[#6d6075]">{!allowed ? (es ? "Solo lectura" : "Read only") : dirty
        ? (es ? "Cambios sin guardar" : "Unsaved changes") : savedText ? (es ? "Comentario guardado" : "Comment saved") : (es ? "Sin comentario guardado" : "No saved comment")}
        {saved?.actorName && <> · {saved.actorName}</>}{saved?.recordedAt && <> · <time dateTime={saved.recordedAt}>{new Date(saved.recordedAt).toLocaleString(es ? "es-MX" : "en-US")}</time></>}
      </p>
    </div>
  </section>;
}
