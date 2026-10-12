import { createHash } from "node:crypto";

export const quoteIdentifier = (name) => `"${name.replaceAll('"', '""')}"`;
const telemetry = new Set(["marketing_page_views", "activity_logs", "quote_activity_log", "email_logs"]);
const transient = new Set(["sessions", "password_reset_tokens"]);
const settings = /^(ai_|email_(config|senders|templates|triggers|event_types)|platform_|pricing_|website_config|seo_settings|ustorage_(settings|branches)|whatsapp_config|stripe_profiles|admin_workspace_sections)/;

export function classifyDifference(table) {
  if (telemetry.has(table)) return "telemetry-review";
  if (transient.has(table)) return "session-token-review";
  if (settings.test(table)) return "settings-change-candidate";
  return "unexplained-customer-data";
}

// Fixed, aggregate-only predicates: no stored values, row identifiers, hashes of
// credentials, prompts, addresses, contact data or connection strings are emitted.
export const configurationChecks = [
  ["ai_agent_config", "active_sonnet_55", "active = true AND model = 'claude-sonnet-5-5'"],
  ["ai_agent_config", "active_other_model", "active = true AND model IS DISTINCT FROM 'claude-sonnet-5-5'"],
  ["ai_agent_config", "prompt_present", "nullif(btrim(system_prompt), '') IS NOT NULL"],
  ["ai_models", "sonnet_55_catalog_active", "model_id = 'claude-sonnet-5-5' AND is_active = true"],
  ["stripe_profiles", "live_credentials_present", "nullif(live_secret_key, '') IS NOT NULL AND nullif(live_publishable_key, '') IS NOT NULL"],
  ["stripe_profiles", "sandbox_credentials_present", "nullif(sandbox_secret_key, '') IS NOT NULL AND nullif(sandbox_publishable_key, '') IS NOT NULL"],
  ["ustorage_settings", "restricted_policy", "branch_moves_enabled = true AND general_moves_enabled = false"],
  ["user_roles", "non_legacy_role_grants", "role NOT IN ('client', 'mover', 'admin')"],
  ["user_roles", "active_admin_grants", "role = 'admin' AND is_active = true"],
  ["platform_roles", "accounting_role_present", "slug = 'accounting' AND is_active = true"],
  ["platform_roles", "operations_role_present", "slug = 'operations' AND is_active = true"],
  ["platform_roles", "super_admin_role_present", "slug = 'super_admin' AND is_active = true"],
  ["users", "password_accounts_present", "nullif(password, '') IS NOT NULL"],
  ["crm_outbox", "backlog_present", "true"],
  ["email_config", "configuration_present", "true"],
  ["whatsapp_config", "whatsapp_configuration_present", "true"],
  ["users", "synthetic_email_candidates", "email LIKE '%@example.test'"],
];

function columnsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Deliberately narrow canonicalization, not a general SQL equivalence engine.
// Unexpected predicates fail closed. Never accept an arbitrary partial index
// as proof of whole-table uniqueness.
export function normalizePredicate(value) {
  if (!value) return null;
  const bare = value.replace(/"[^"]+"\./g, "").replaceAll('"', "").replace(/[()]/g, "").trim().toLowerCase();
  return /^[a-z_][a-z0-9_]*\s+is\s+not\s+null$/.test(bare)
    ? bare.replace(/\s+/g, " ") : `unsupported:${value}`;
}

export function normalizeType(type) {
  return type.toLowerCase().replaceAll("character varying", "varchar")
    .replaceAll("timestamp without time zone", "timestamp")
    .replaceAll("numeric", "decimal").replace(/\s+/g, "");
}

export function validateCounts(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length ||
      Object.entries(value).some(([k, v]) => !/^[a-z][a-z0-9_]*$/.test(k) || !Number.isSafeInteger(v) || v < 0)) {
    throw new Error("Invalid aggregate baseline");
  }
  return value;
}

/** client is a dedicated pg client, never an application pool with startup hooks. */
export async function verifyMigration(client, expected, options) {
  const { baseline, environment, snapshotLabel, baselineMetadata, previousConfiguration } = options;
  const report = {
    version: 1, environment, snapshotLabel, checkedAt: new Date().toISOString(),
    baseline: baselineMetadata, databaseFingerprint: null, snapshot: null,
    transaction: "REPEATABLE READ READ ONLY; always rolled back",
    coverage: [], extraTables: [], counts: {}, differences: [], constraints: [],
    relationships: [], configuration: {}, configurationDifferences: [],
    candidateActivity: [], limits: [
      "No current source connection or fresh source export was checked.",
      "Aggregate counts do not prove row content equality or absence of test records.",
      "Settings changes and post-export activity are candidates for review, not approved exclusions.",
      "Credential presence does not establish validity; no credentials are copied or reused.",
      "Model presence does not validate compatible request parameters or live AI behavior.",
      "Application soft/polymorphic references are not all enforceable foreign keys.",
      "This report is not authorization to synchronize, publish, delete, or change domains.",
    ],
  };
  const count = async (sql, params = []) => {
    const { rows } = await client.query(sql, params);
    const result = Number(rows[0].count);
    if (!Number.isSafeInteger(result) || result < 0) throw new Error("Unsafe aggregate");
    return result;
  };
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL lock_timeout = '2s'");
    const { rows: identity } = await client.query(
      "SELECT current_database() AS database_name, inet_server_addr()::text AS server_address, inet_server_port() AS server_port, pg_current_snapshot()::text AS snapshot, current_setting('transaction_read_only') AS read_only",
    );
    if (identity[0].read_only !== "on") throw new Error("Read-only transaction required");
    const { database_name, server_address, server_port, snapshot } = identity[0];
    report.databaseFingerprint = createHash("sha256")
      .update(JSON.stringify([database_name, server_address, server_port])).digest("hex");
    report.snapshot = snapshot;
    const { rows: actual } = await client.query(
      `SELECT t.relname AS table_name, a.attname AS column_name,
        CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
        format_type(a.atttypid, a.atttypmod) AS sql_type
      FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a ON a.attrelid = t.oid
      WHERE n.nspname = 'public' AND t.relkind IN ('r', 'p')
        AND a.attnum > 0 AND NOT a.attisdropped ORDER BY t.relname, a.attnum`,
    );
    const actualTables = new Map();
    for (const row of actual) {
      if (!actualTables.has(row.table_name)) actualTables.set(row.table_name, new Map());
      actualTables.get(row.table_name).set(row.column_name, row);
    }
    const expectedNames = new Set(expected.map(t => t.name));
    report.extraTables = [...actualTables.keys()].filter(t => !expectedNames.has(t)).sort();
    const { rows: constraints } = await client.query(`
      SELECT t.relname AS table_name, c.contype AS kind, c.convalidated AS validated,
        ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, ord)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.ord) AS columns,
        ft.relname AS foreign_table,
        ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, ord)
          JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.ord) AS foreign_columns
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace ns ON ns.oid = t.relnamespace
      LEFT JOIN pg_class ft ON ft.oid = c.confrelid
      WHERE ns.nspname = 'public'`);
    const { rows: uniqueIndexes } = await client.query(`
      SELECT t.relname AS table_name,
        ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(n, ord)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n
           WHERE k.ord <= i.indnkeyatts ORDER BY k.ord) AS columns,
         pg_get_expr(i.indpred, i.indrelid) AS predicate
      FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace ns ON ns.oid = t.relnamespace
       WHERE ns.nspname = 'public' AND i.indisunique AND i.indisvalid AND i.indisready`);
    report.constraints = constraints.filter(c => !c.validated).map(c => ({
      table: expectedNames.has(c.table_name) ? c.table_name : "non-code-table", kind: c.kind, validated: false,
    }));
    for (const table of expected) {
      const cols = actualTables.get(table.name);
      const missingColumns = table.columns.filter(c => !cols?.has(c.name)).map(c => c.name);
      const extraColumns = [...(cols?.keys() ?? [])].filter(c => !table.columns.some(e => e.name === c));
      const nullableMismatches = table.columns.filter(c => cols?.has(c.name) &&
        c.notNull !== (cols.get(c.name).is_nullable === "NO")).map(c => c.name);
      const typeMismatches = table.columns.filter(c => cols?.has(c.name) &&
        normalizeType(c.sqlType) !== normalizeType(cols.get(c.name).sql_type)).map(c => c.name);
      const missingConstraints = [];
      for (const key of table.keys) {
        const candidates = key.kind === "u" ? uniqueIndexes : constraints.filter(c => c.kind === key.kind);
        if (!candidates.some(c => c.table_name === table.name && columnsEqual(c.columns, key.columns) &&
          normalizePredicate(c.predicate) === normalizePredicate(key.predicate))) {
          missingConstraints.push({ kind: key.kind, columns: key.columns, ...(key.predicate ? { predicate: key.predicate } : {}) });
        }
      }
      report.coverage.push({ table: table.name, present: !!cols, missingColumns, extraColumns, nullableMismatches, typeMismatches, missingConstraints });
      if (!cols) continue;
      const current = await count(`SELECT count(*) FROM public.${quoteIdentifier(table.name)}`);
      report.counts[table.name] = current;
      if (baseline && Object.hasOwn(baseline, table.name) && baseline[table.name] !== current) {
        report.differences.push({ table: table.name, baseline: baseline[table.name], current,
          delta: current - baseline[table.name], category: classifyDifference(table.name) });
      }
      const timeColumn = cols.has("created_at") ? "created_at" : cols.has("updated_at") ? "updated_at" : null;
      if (timeColumn && baselineMetadata.activityAfterUtc) {
        report.candidateActivity.push({ table: table.name, timeColumn,
          count: await count(`SELECT count(*) FROM public.${quoteIdentifier(table.name)} WHERE ${quoteIdentifier(timeColumn)} > $1::timestamptz`,
            [baselineMetadata.activityAfterUtc]),
          category: classifyDifference(table.name), disposition: "review-only; timestamps are not test evidence" });
      }
      for (const fk of table.foreignKeys) {
        const target = actualTables.get(fk.foreignTable);
        const available = fk.columns.every(c => cols.has(c)) && fk.foreignColumns.every(c => target?.has(c));
        const installed = constraints.some(c => c.kind === "f" && c.table_name === table.name &&
          c.foreign_table === fk.foreignTable && columnsEqual(c.columns, fk.columns) &&
          columnsEqual(c.foreign_columns, fk.foreignColumns));
        const match = fk.columns.map((c, i) => `p.${quoteIdentifier(fk.foreignColumns[i])} = s.${quoteIdentifier(c)}`).join(" AND ");
        const nonNull = fk.columns.map(c => `s.${quoteIdentifier(c)} IS NOT NULL`).join(" AND ");
        report.relationships.push({ table: table.name, columns: fk.columns, target: fk.foreignTable,
          installed, checked: available, orphanCount: available ? await count(
            `SELECT count(*) FROM public.${quoteIdentifier(table.name)} s WHERE ${nonNull} AND NOT EXISTS (SELECT 1 FROM public.${quoteIdentifier(fk.foreignTable)} p WHERE ${match})`) : null });
      }
    }
    // Baseline-only historical tables still receive count coverage. Their schema
    // has no code contract, so their presence remains an explicit review item.
    for (const table of Object.keys(baseline ?? {})) {
      if (!expectedNames.has(table) && actualTables.has(table)) {
        const current = await count(`SELECT count(*) FROM public.${quoteIdentifier(table)}`);
        report.counts[table] = current;
        if (current !== baseline[table]) {
          report.differences.push({ table, baseline: baseline[table], current,
            delta: current - baseline[table], category: classifyDifference(table) });
        }
      }
    }
    // Known historical soft reference not declared as a database FK.
    if (actualTables.get("quotes")?.has("selected_bid_id") && actualTables.get("quote_bids")?.has("id")) {
      report.relationships.push({ table: "quotes", columns: ["selected_bid_id"], target: "quote_bids",
        softReference: true, checked: true, orphanCount: await count(
          'SELECT count(*) FROM public.quotes s WHERE selected_bid_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.quote_bids p WHERE p.id = s.selected_bid_id)') });
    }
    for (const [table, name, predicate] of configurationChecks) {
      const complete = report.coverage.find(c => c.table === table && c.present && !c.missingColumns.length);
      report.configuration[name] = complete ? await count(
        `SELECT count(*) FROM public.${quoteIdentifier(table)} WHERE ${predicate}`) : null;
      if (previousConfiguration && Object.hasOwn(previousConfiguration, name) &&
          previousConfiguration[name] !== report.configuration[name]) {
        report.configurationDifferences.push({ check: name, changed: true, category: "settings-change-candidate" });
      }
    }
    report.baselineCoverage = baseline ? {
      codeTablesWithoutBaseline: [...expectedNames].filter(t => !Object.hasOwn(baseline, t)),
      baselineTablesWithoutCode: Object.keys(baseline).filter(t => !expectedNames.has(t)),
      baselineTablesMissingFromDatabase: Object.keys(baseline).filter(t => !actualTables.has(t)),
    } : null;
    if (!baseline) report.limits.push("Row-count baseline is unavailable; no baseline comparison was possible.");
    if (!previousConfiguration) report.limits.push("No source configuration aggregates supplied; configuration content parity is unverified.");
    report.configurationBaselineCoverage = previousConfiguration ? {
      missingChecks: configurationChecks.map(([, name]) => name).filter(name => !Object.hasOwn(previousConfiguration, name)),
    } : null;
    if (report.configurationBaselineCoverage?.missingChecks.length) {
      report.limits.push("Supplied configuration baseline is incomplete; uncovered checks have no source comparison.");
    }
    for (const artifact of baselineMetadata.artifacts ?? []) {
      if (!artifact.available) report.limits.push(`Required evidence artifact unavailable: ${artifact.name}; archive validity and recovery readiness remain unverified.`);
    }
    report.structuralFailures = report.coverage.filter(c => !c.present || c.missingColumns.length ||
      c.extraColumns.length || c.nullableMismatches.length || c.typeMismatches.length || c.missingConstraints.length).length +
      report.relationships.filter(r => !r.checked || r.orphanCount > 0 || r.installed === false).length +
      report.constraints.length + report.extraTables.length;
    report.baselineIncomplete = !baseline || report.baselineCoverage.codeTablesWithoutBaseline.length > 0 ||
      report.baselineCoverage.baselineTablesMissingFromDatabase.length > 0;
    report.configurationFindings = [];
    for (const check of ["active_sonnet_55", "sonnet_55_catalog_active", "prompt_present", "active_admin_grants"]) {
      if (!(report.configuration[check] > 0)) report.configurationFindings.push({ check, finding: "required-presence-unverified" });
    }
    if (report.configuration.active_other_model !== 0) {
      report.configurationFindings.push({ check: "active_other_model", finding: "working-model-selection-needs-review" });
    }
    report.status = report.structuralFailures ? "blocked-structure" : report.baselineIncomplete ? "incomplete-baseline" :
      report.differences.length || report.configurationDifferences.length || report.configurationFindings.length ||
        report.configurationBaselineCoverage?.missingChecks.length ?
        "review-required" : "aggregate-checks-pass";
    return report;
  } finally {
    await client.query("ROLLBACK");
  }
}
