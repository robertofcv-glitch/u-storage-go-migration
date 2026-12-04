/** Retained handoff evidence belongs to Activity, not the active stage task. */
export function ServiceHandoffHistory({ workflow, lang }: { workflow: any; lang: "es" | "en" }) {
  if (!workflow) return null;
  const text = (es: string, en: string) => lang === "es" ? es : en;
  const labels: Record<string, string> = {
    contact: text("Contacto", "Contact"), route: text("Ruta y accesos", "Route & access"),
    inventory: text("Inventario", "Inventory"), appointment: text("Fecha y hora", "Date & time"),
    allocation: text("Asignación", "Allocation"), handoff: text("Ajustes y entrega", "Adjustments & handoff"),
    cx_submitted: text("CX envió a Operaciones", "CX submitted to Operations"),
    return_to_cx: text("Operaciones devolvió a CX", "Operations returned to CX"),
    complete_operations: text("Operaciones aprobó preparación", "Operations approved preparation"),
    note_operations: text("Nota de Operaciones", "Operations note"),
    review_operations: text("Revisión de sección", "Section review"),
  };
  return <section className="space-y-3 border-t pt-4" aria-label={text("Historial de entrega", "Handoff history")}>
    <h3 className="font-semibold">{text("Historial de entrega", "Handoff history")}</h3>
    {workflow.history?.length ? [...workflow.history].reverse().map((event: any, index: number) => <div key={`${event.at}-${index}`} className="border-l-2 border-[#d9d0df] pl-3 text-sm">
      <p className="font-medium">{labels[event.action] || event.action}</p>
      <p className="text-xs text-muted-foreground">{event.actorId} · {event.at ? new Date(event.at).toLocaleString(lang === "es" ? "es-MX" : "en-US") : ""} · {text("ciclo", "cycle")} {event.cycle}</p>
      {event.data?.returned?.explanation && <p className="mt-1 whitespace-pre-wrap">{event.data.returned.explanation}</p>}
      {event.data?.note && <p className="mt-1 whitespace-pre-wrap">{event.data.note}</p>}
      {event.data?.review && <p className="mt-1 whitespace-pre-wrap">{labels[event.data.review.section] || text("Sección revisada", "Reviewed section")}{event.data.review.note ? ` · ${event.data.review.note}` : ""}</p>}
      {event.data?.submission?.response && <p className="mt-1 whitespace-pre-wrap">{text("Respuesta CX:", "CX response:")} {event.data.submission.response}</p>}
    </div>) : <p className="text-sm text-muted-foreground">{text("Sin ciclos anteriores.", "No earlier cycles.")}</p>}
  </section>;
}
