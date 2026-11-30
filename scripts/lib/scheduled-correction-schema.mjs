// Managed-development preparation only. Never executes SQL or connects.
// These four absent tables were demonstrated on both managed targets.
export const correctionDependencyTables = [
  "partner_service_evidence", "quote_adjustment_refunds", "quote_price_adjustments", "mover_incident_events",
];

export function correctionDependencyDdl(exportedSchema) {
  const statements = exportedSchema.split(";").map(s => s.trim()).filter(Boolean);
  const selected = statements.filter(statement => correctionDependencyTables.some(table =>
    statement.startsWith(`CREATE TABLE "${table}" (`) ||
    statement.startsWith(`ALTER TABLE "${table}" ADD CONSTRAINT `) ||
    new RegExp(`^CREATE (?:UNIQUE )?INDEX "[a-z_]+" ON "${table}" `).test(statement)));
  for (const table of correctionDependencyTables) {
    if (selected.filter(s => s.startsWith(`CREATE TABLE "${table}" (`)).length !== 1)
      throw new Error("Declared dependency schema could not be selected completely");
  }
  // No IF NOT EXISTS: conflicting/partial structures must stop, not be accepted.
  return selected.map(s => s + ";").join("\n");
}
