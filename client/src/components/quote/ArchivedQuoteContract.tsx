export function ArchivedQuoteContract({ draft, lang }: {
  draft?: Record<string, unknown> | null; lang: "es" | "en";
}) {
  if (!draft || !["terms", "exclusions", "policyVersion", "termsConfirmed"].some(key => draft[key])) return null;
  const es = lang === "es";
  return <details className="rounded-lg border p-4 text-sm" data-testid="archived-quote-contract">
    <summary className="cursor-pointer font-semibold">{es ? "Contrato histórico · archivo" : "Historical contract · archive"}</summary>
    <p className="my-3 text-xs">{es
      ? "Solo consulta. Estos datos se conservan como historial; no son requisitos ni se copian a nuevas cotizaciones. Las ofertas ya enviadas conservan su documento original."
      : "Read-only history. These saved details are not requirements and are not copied to new quotations. Already sent offers retain their original documents."}</p>
    <dl className="space-y-3">{[
      [es ? "Términos guardados" : "Saved terms", draft.terms],
      [es ? "Exclusiones guardadas" : "Saved exclusions", draft.exclusions],
      [es ? "Versión de política guardada" : "Saved policy version", draft.policyVersion],
      [es ? "Revisión histórica" : "Historical review", draft.termsConfirmed === true
        ? (es ? "Registrada" : "Recorded") : (es ? "Sin revisión registrada" : "No review recorded")],
    ].map(([label, value]) => <div key={String(label)}><dt className="text-muted-foreground">{String(label)}</dt>
      <dd className="whitespace-pre-wrap">{typeof value === "string" && value ? value : "—"}</dd></div>)}</dl>
  </details>;
}
