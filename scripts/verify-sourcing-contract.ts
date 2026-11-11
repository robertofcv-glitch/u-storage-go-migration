/**
 * Read-only managed-development acceptance. No DDL or business commands.
 * Run with PGOPTIONS='-c default_transaction_read_only=on' node --import tsx ...
 * Deliberately refuses other targets; production acceptance is owner-coordinated.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { db, pool } from "../server/db";
import { partnerParticipation, sourcingLaunch, sourcingCommitments, sourcingCommands,
  sourcingRounds, quoteInvitations, quoteBids } from "../shared/schema";
import { biddingSchemaReady } from "../server/services/biddingSchemaReadiness";
import { inspectSourcingReadSchema } from "../server/services/sourcingReadSchema";
import { listOperationsPartners } from "../server/services/partnerParticipation";
import { sourcingSummary, directLaunchEnabled } from "../server/services/quoteSourcing";
import { biddingSummary, biddingLaunchEnabled, partnerBidInvitations } from "../server/services/sourcingBidding";

try {
  const identity = (await pool.query("SELECT current_database() target,current_setting('transaction_read_only') read_only")).rows[0];
  assert.equal(identity.target, "heliumdb");
  assert.equal(identity.read_only, "on");
  const tables = [partnerParticipation, sourcingLaunch, sourcingCommitments, sourcingCommands,
    sourcingRounds, quoteInvitations, quoteBids];
  const metadata = (await pool.query(`SELECT table_name,column_name,is_nullable,data_type,
    udt_name,column_default FROM information_schema.columns WHERE table_schema='public'`)).rows;
  let checkedColumns = 0;
  for (const table of tables) for (const column of Object.values(getTableColumns(table))) {
    const actual = metadata.find(r => r.table_name === getTableName(table) && r.column_name === column.name);
    assert.ok(actual, `${getTableName(table)}.${column.name}`);
    assert.equal(actual.is_nullable, column.notNull ? "NO" : "YES", `${getTableName(table)}.${column.name} nullability`);
    const expectedType = column.getSQLType();
    const compatible = expectedType.startsWith("varchar") ? actual.data_type === "character varying"
      : expectedType.startsWith("numeric") ? actual.data_type === "numeric"
      : expectedType === "timestamp with time zone" ? actual.data_type === expectedType
      : expectedType === "timestamp" ? actual.data_type === "timestamp without time zone"
      : actual.data_type === expectedType;
    assert.ok(compatible, `${getTableName(table)}.${column.name} type ${expectedType}`);
    checkedColumns++;
  }
  assert.equal(await inspectSourcingReadSchema(), true);
  assert.equal(await biddingSchemaReady(), true, "all tables, keys, eight indexes and enabled reviewed guards");
  const definitions = [
    ["guard_sourcing_packet", "0064_direct_sourcing.sql", "sourcing_packet_guard", "sourcing_commitments", 27],
    ["guard_sourcing_command", "0064_direct_sourcing.sql", "sourcing_command_guard", "sourcing_commands", 27],
    ["guard_sourcing_quote", "0064_direct_sourcing.sql", "sourcing_quote_guard", "quotes", 19],
    ["guard_sourcing_round", "0065_sourcing_bidding.sql", "sourcing_round_guard", "sourcing_rounds", 27],
    ["guard_round_bid", "0065_sourcing_bidding.sql", "sourcing_bid_guard", "quote_bids", 31],
  ] as const;
  for (const [name, file, trigger, table, type] of definitions) {
    const source = await readFile(`migrations/${file}`, "utf8");
    const body = source.match(new RegExp(`CREATE OR REPLACE FUNCTION ${name}\\(\\)[\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`))?.[1];
    assert.ok(body);
    const result = await pool.query(`SELECT p.prosrc,p.prosecdef,p.proconfig,l.lanname,t.tgenabled,t.tgtype,t.tgnargs,t.tgqual IS NULL unconditional
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
      JOIN pg_trigger t ON t.tgfoid=p.oid JOIN pg_class c ON c.oid=t.tgrelid
      WHERE n.nspname='public' AND p.proname=$1 AND p.pronargs=0 AND t.tgname=$2
        AND c.relnamespace=n.oid AND c.relname=$3 AND NOT t.tgisinternal`, [name, trigger, table]);
    assert.equal(result.rowCount, 1);
    assert.deepEqual(result.rows[0], { prosrc: body, prosecdef: false, proconfig: null, lanname: "plpgsql",
      tgenabled: "O", tgtype: type, tgnargs: 0, unconditional: true });
  }
  const participationKeys = (await pool.query(`SELECT contype,convalidated,pg_get_constraintdef(oid) definition
    FROM pg_constraint WHERE conrelid='public.partner_participation'::regclass ORDER BY contype,definition`)).rows;
  assert.deepEqual(participationKeys, [
    { contype: "f", convalidated: true, definition: "FOREIGN KEY (mover_profile_id) REFERENCES mover_profiles(id) ON DELETE CASCADE" },
    { contype: "f", convalidated: true, definition: "FOREIGN KEY (reviewed_by) REFERENCES users(id)" },
    { contype: "p", convalidated: true, definition: "PRIMARY KEY (mover_profile_id)" },
  ]);
  for (const [column, defaultValue] of [["enabled", "false"], ["direct_allocation", "false"],
    ["bidding", "false"], ["version", "1"], ["reviewed_at", "now()"]]) {
    assert.equal(metadata.find(r => r.table_name === "partner_participation" && r.column_name === column)?.column_default, defaultValue);
  }
  assert.equal(await directLaunchEnabled(), false);
  assert.equal(await biddingLaunchEnabled(), false);
  const movers = (await pool.query("SELECT id FROM mover_profiles")).rows;
  for (const { id } of movers) await partnerBidInvitations(id);
  const quotes = (await pool.query("SELECT id FROM quotes")).rows;
  for (const { id } of quotes) {
    assert.equal((await sourcingSummary(id)).enabled, false);
    assert.equal((await biddingSummary(id)).enabled, false);
  }
  const partners = await listOperationsPartners();
  const totals = (await db.execute(sql`SELECT
    (SELECT count(*) FROM partner_participation) participation,
    (SELECT count(*) FROM sourcing_launch) launch,
    (SELECT count(*) FROM sourcing_commitments) commitments,
    (SELECT count(*) FROM sourcing_rounds) rounds,
    (SELECT count(*) FROM sourcing_commands) commands`)).rows[0];
  for (const value of Object.values(totals)) assert.equal(value, "0", "no backfill, launch or business evidence");
  console.log(JSON.stringify({ target: identity.target, readOnly: true, tables: tables.map(getTableName),
    checkedColumns, exactReviewedGuards: 5, sourcingIndexes: 8, participationConstraints: 3,
    moverReadContexts: movers.length, quoteReadContexts: quotes.length, operationsPartners: partners.length,
    backfilled: false, directEnabled: false, biddingEnabled: false }));
} finally { await pool.end(); }
