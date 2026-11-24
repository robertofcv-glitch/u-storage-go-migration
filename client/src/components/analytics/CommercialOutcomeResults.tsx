import { Link } from "wouter";
import type { CommercialOutcomeReport } from "@shared/commercialOutcome";
import { LOSS_REASON_LABELS } from "@shared/quoteFinance";

/** Shares the funnel cohort rather than introducing a hidden recognition date. */
export function CommercialOutcomeResults({ report, spanish, names = {} }: {
  report: CommercialOutcomeReport; spanish: boolean; names?: Record<string, string>;
}) {
  const t = (es: string, en: string) => spanish ? es : en;
  const classifications: Record<string, string> = {
    verified_command_completion: t("Realización verificada por acción autorizada", "Verified authorized performance"),
    historical_finished_service_requires_reconciliation: t("Realización histórica pendiente de conciliación", "Legacy performance requires reconciliation"),
    missing_or_inconsistent_completion_evidence: t("Cierre inconsistente; requiere revisión", "Inconsistent completion; review required"),
    legacy_cancellation_requires_review: t("Cancelación histórica pendiente de revisión", "Legacy cancellation requires review"),
    inconsistent_booking_handoff: t("Reserva sin entrega operativa coherente", "Booking handoff needs review"),
  };
  const closed = report.closedOutcomes;
  const reasonLabel = (code: string) => (LOSS_REASON_LABELS as Record<string, { es: string; en: string }>)[code]?.[spanish ? "es" : "en"]
    || (code === "uncategorized" ? t("Pérdida histórica sin categoría", "Historical loss uncategorized") : code);
  return <section className="space-y-3 rounded-xl border bg-card p-4" data-testid="commercial-outcome-results">
    <h3 className="font-semibold">{t("Resultados de venta · cohorte de solicitudes", "Sales results · submission cohort")}</h3>
    <p className="text-xs text-muted-foreground">{t(
      "Misma cohorte de recepción (fechas UTC) y filtros que el embudo. Los cierres muestran ubicación comercial, incluidos avances administrativos: no acreditan pago ni ejecución. Crédito al responsable original de confirmación, no al responsable de seguimiento actual. No es reconocimiento contable.",
      "Same submission cohort (UTC dates) and filters as the funnel. Closed counts show commercial placement, including administrative advances: not proof of payment or performance. Credit belongs to the original confirmation owner, not the current follow-up assignee. Not accounting recognition.")}</p>
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div><dt>{t("Reservas confirmadas pendientes", "Confirmed bookings awaiting execution")}</dt><dd className="text-xl font-semibold">{report.bookings}</dd></div>
      <div><dt>{t("Servicios realizados", "Completed services")}</dt><dd className="text-xl font-semibold">{report.completed}</dd></div>
      <div><dt>{t("Ventas acreditadas", "Credited sales")}</dt><dd className="text-xl font-semibold">{report.creditedSales}</dd></div>
      <div><dt>{t("Cancelaciones con crédito pendiente", "Cancellations pending sales determination")}</dt><dd className="text-xl font-semibold">{report.cancellationPending}</dd></div>
    </dl>
    {closed && <section className="rounded-lg border border-[#4e2069]/15 bg-[#fbf9fc] p-3" data-testid="closed-outcomes-report">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold">{t("Grupo Cerrada · resultados actuales", "Closed group · current outcomes")}</h4>
        <span className="font-mono text-xs text-muted-foreground">{closed.total} {t("cotizaciones únicas", "unique quotes")}</span>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div><dt>{t("Programada", "Booked")}</dt><dd className="font-semibold tabular-nums">{closed.confirmed}</dd></div>
        <div><dt>{t("Realizada", "Performed")}</dt><dd className="font-semibold tabular-nums">{closed.completed}</dd></div>
        <div><dt>{t("Perdida", "Lost")}</dt><dd className="font-semibold tabular-nums">{closed.lost}</dd></div>
        <div><dt>{t("Cancelada", "Cancelled")}</dt><dd className="font-semibold tabular-nums">{closed.cancelled}</dd></div>
      </dl>
      {!!report.lossReasons?.length && <div className="mt-3 border-t pt-3">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("Motivos de pérdida", "Loss reasons")}</h5>
        <ul className="mt-1 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          {report.lossReasons.map(row => <li key={row.reasonCode} className="flex justify-between gap-3"><span>{reasonLabel(row.reasonCode)}</span><span className="font-mono tabular-nums">{row.count}</span></li>)}
        </ul>
      </div>}
    </section>}
    <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{t(
      "Crédito por cancelación: pendiente de aprobación del propietario. No se interpreta como cero ni se activa una fórmula. El importe adeudado de reembolso y los fondos en disputa no son venta ganada. Cancelaciones totalmente reembolsadas no reciben crédito.",
      "Cancellation credit: pending owner approval. This is not zero and no formula is activated. Outstanding refund obligations and disputed funds are not earned sales. Fully refunded cancellations receive no credit.")}</p>
    {report.currencies.map(row => <div key={row.currency} className="rounded border p-3 text-sm">
      <b>{row.currency}</b> · {t("Valor contratado de servicios realizados", "Completed-service contract value")}: {row.completedContractValue ?? t("Pendiente de evidencia", "Pending evidence")}
      <p>{t("Venta por cancelación", "Cancellation sales amount")}: {t("Pendiente de determinación", "Pending determination")} · {row.pendingCancellationCount}</p>
      <p>{t("Revisión financiera pendiente", "Pending financial review")}: {row.financialReviewCount}</p>
      <p className="text-xs text-muted-foreground">{t("El valor contratado no es cobro neto, ingreso ganado ni comisión. Consulta cobros, reembolsos y obligaciones por separado.", "Contract value is not net cash, earned income or commission. See collections, refunds and obligations separately.")}</p>
    </div>)}
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>
      <th>{t("Responsable de confirmación", "Confirmation owner")}</th><th>{t("Reservas", "Bookings")}</th><th>{t("Realizados / ventas", "Completed / sales")}</th><th>{t("Cancelaciones pendientes", "Pending cancellations")}</th>
    </tr></thead><tbody>{report.owners.map(row => <tr key={row.id}><td>{row.id === "unassigned" ? t("Sin atribución verificable", "Unknown attribution") : names[row.id] || row.id}</td><td>{row.bookings}</td><td>{row.completed} / {row.creditedSales}</td><td>{row.cancellationPending}</td></tr>)}</tbody></table></div>
    <details><summary>{t("Compatibilidad y revisión histórica", "Compatibility and historical review")} · {report.reviewNeeded}</summary>
      <p className="text-xs">{t("Sin reclasificación ni conciliación automática; requieren aprobación separada.", "No automatic reclassification or backfill; reconciliation requires separate approval.")}</p>
      {report.compatibility.map(row => <p key={row.quoteId} className="break-words text-sm"><Link href={`/admin/dashboard/quotes/${row.quoteId}`}>{row.quoteId}</Link> · {row.serviceId && <Link href={`/admin/dashboard/services/${row.serviceId}`}>{t("Servicio", "Service")}</Link>} · {classifications[row.classification] || t("Requiere revisión", "Requires review")}</p>)}
    </details>
  </section>;
}
