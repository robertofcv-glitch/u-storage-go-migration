export function QuotePreviousReferences({ isSpanish, exclude }: { isSpanish: boolean; exclude?: string }) {
  let references: string[] = [];
  try {
    const stored = JSON.parse(sessionStorage.getItem("quote_reference_history") || "[]");
    if (Array.isArray(stored)) references = stored.filter(value => typeof value === "string" && value !== exclude).slice(0, 10);
  } catch {}
  if (!references.length) return null;
  return <details className="mx-auto mb-5 max-w-5xl rounded-lg border p-4 text-sm">
    <summary className="cursor-pointer font-semibold">{isSpanish ? "Cotizaciones anteriores (requieren verificación)" : "Previous quotes (verification required)"}</summary>
    <ul className="mt-2 space-y-2">{references.map(reference => <li key={reference}>
      <a className="underline" href={`/quote-access?reference=${encodeURIComponent(reference)}`}>{reference}</a>
    </li>)}</ul>
  </details>;
}
