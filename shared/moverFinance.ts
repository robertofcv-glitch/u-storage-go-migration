/** Read-only evidence, never a payable ledger or payout instruction. */
export type MoverFinanceRow = {
  id: string;
  quoteId: string;
  source: "sourcing_commitment" | "bid" | "assignment" | "customer_receipt" | "customer_refund" | "customer_adjustment" | "customer_additional_receipt";
  sourceId: string;
  stage: string;
  recordedAt: string | null;
  periodBasis: "recorded_at" | "effective_at" | "submitted_at";
  amount: string | null;
  currency: string | null;
  basis: string;
  terms: string | null;
  serviceWindow: { startsAt: string; endsAt: string; timezone: string | null } | null;
  current: boolean | null;
  internal: boolean;
  serviceStage: string | null;
  exceptions: string[];
  earned: null;
  due: null;
  settled: null;
  commission: null;
  net: null;
};
export type MoverFinanceView = {
  companyId: string;
  companyName: string;
  internal: boolean;
  rows: MoverFinanceRow[];
  sources: { source: string; state: "available" | "unavailable" | "not_configured"; reason: string }[];
  period: { from: string | null; to: string | null; basis: string };
  totals: null;
  missingBasis: { earned: string; due: string; settled: string; commission: string; net: string };
};
export type MoverFinanceFilters = {
  from?: string; to?: string; currency?: string; stage?: string; exception?: string;
};
export function filterMoverFinance(rows: MoverFinanceRow[], filters: MoverFinanceFilters) {
  return rows.filter(row => (!filters.from || !!row.recordedAt && row.recordedAt.slice(0, 10) >= filters.from)
    && (!filters.to || !!row.recordedAt && row.recordedAt.slice(0, 10) <= filters.to)
    && (!filters.currency || row.currency === filters.currency)
    && (!filters.stage || row.stage === filters.stage)
    && (!filters.exception || row.exceptions.includes(filters.exception)));
}
// Preserve arbitrary source precision; round only the displayed decimal, without
// IEEE-754 conversion. Stored source amounts and CSV values remain unchanged.
export function displayMoverMoney(value: string | null, currency: string | null): string {
  if (value === null || !/^-?\d+(\.\d+)?$/.test(value) || !currency) return "Unknown";
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  let minor = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  if (Number(fraction[2] || "0") >= 5) minor++;
  return `${negative && minor ? "-" : ""}${(minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(minor % 100n).padStart(2, "0")} ${currency}`;
}
export function moverFinanceCsv(view: MoverFinanceView) {
  // Every cell is quoted; guard spreadsheet formula injection in source strings.
  const cell = (value: unknown) => {
    const text = value == null ? "Unknown" : String(value);
    return `"${(/^[\s]*[=+\-@]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`;
  };
  const columns = ["recordType", "companyId", "source", "sourceState", "sourceId", "quoteId", "basis", "sourceAmount", "displayAmount", "currency", "stage",
    "recordedAt", "periodBasis", "current", "internal", "serviceStage", "exceptions", "earned", "due", "settled", "commission", "net"] as const;
  const csvRow = (values: Record<string, unknown>) => columns.map(key => cell(values[key])).join(",");
  // Availability and period metadata remain visible even for an empty export.
  const metadata = [
    csvRow({ recordType: "period", companyId: view.companyId, basis: view.period.basis,
      recordedAt: `${view.period.from || "unbounded"} / ${view.period.to || "unbounded"}` }),
    ...view.sources.map(source => csvRow({ recordType: "source_availability", companyId: view.companyId,
      source: source.source, sourceState: source.state, basis: source.reason })),
  ];
  return "\uFEFF" + [columns.join(","), ...metadata, ...view.rows.map(row => csvRow({
    ...row, recordType: "evidence", companyId: view.companyId, sourceAmount: row.amount,
    displayAmount: displayMoverMoney(row.amount, row.currency), exceptions: row.exceptions.join(";"), ...view.missingBasis,
  }))].join("\r\n");
}
