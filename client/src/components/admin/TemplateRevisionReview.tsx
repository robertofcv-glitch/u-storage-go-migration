type TemplateContent = {
  subjectEs: string; subjectEn: string; bodyHtmlEs: string; bodyHtmlEn: string;
  bodyTextEs: string | null; bodyTextEn: string | null;
};
/** Source review is intentionally separate from the rendered synthetic preview. */
export function TemplateRevisionReview({ before, after, description }: { before?: TemplateContent; after: TemplateContent; description?: string }) {
  if (!before) return null;
  const fields = ["subjectEs", "bodyHtmlEs", "bodyTextEs", "subjectEn", "bodyHtmlEn", "bodyTextEn"] as const;
  const changed = fields.filter(field => (before[field] ?? "") !== (after[field] ?? ""));
  return <section aria-label="Revisión de cambios" className="space-y-3 rounded-lg border p-4">
    <h3 className="font-semibold">Revisión antes de guardar</h3>
    <p className="text-sm text-muted-foreground">{description || "Esta comparación no aplica cambios. Guardar contenido es una acción separada; no activa envíos ni modifica mensajes históricos."}</p>
    {!changed.length && <p className="text-sm">Sin cambios de contenido.</p>}
    {changed.map(field => <details key={field} className="rounded border p-3">
      <summary className="cursor-pointer text-sm font-medium">{field} · contenido modificado</summary>
      <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">
        <div className="min-w-0"><h4 className="text-sm font-medium">Anterior</h4><pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all text-xs">{before[field] || "(vacío)"}</pre></div>
        <div className="min-w-0"><h4 className="text-sm font-medium">Propuesto</h4><pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all text-xs">{after[field] || "(vacío)"}</pre></div>
      </div>
    </details>)}
  </section>;
}
