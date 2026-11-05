import type { PoolClient } from "pg";
import { DeletionError, tableSql } from "./policy";

export type SnapshotScope = { schema: string; name: string; scope: string };
type Snapshot = { count: number; checksum: string };
const batchSize = 32;

/** One planner invocation only. Never share evidence across requests or between
 * preview and execution. Their existing transactions/locks remain authoritative.
 */
export function deletionSnapshotReader(client: PoolClient, id: string) {
  const cache = new Map<string, Snapshot>();
  const key = (entry: SnapshotScope) => JSON.stringify([entry.schema, entry.name, entry.scope]);
  async function load(scopes: SnapshotScope[]) {
    const pending = [...new Map(scopes.filter(entry => !cache.has(key(entry)))
      .map(entry => [key(entry), entry])).values()];
    for (let offset = 0; offset < pending.length; offset += batchSize) {
      const batch = pending.slice(offset, offset + batchSize);
      const query = batch.map((entry, index) => `SELECT ${index}::int AS snapshot_index,
        count(*)::int AS count,
        md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' ORDER BY md5(to_jsonb(t)::text)), '')) AS checksum
        FROM ${tableSql(entry.schema, entry.name)} t WHERE ${entry.scope}`).join("\nUNION ALL\n");
      const { rows } = await client.query(query, [id]);
      const seen = new Set<number>();
      for (const row of rows) {
        const index = row.snapshot_index;
        if (!Number.isInteger(index) || index < 0 || index >= batch.length || seen.has(index) ||
            !Number.isSafeInteger(row.count) || row.count < 0 ||
            typeof row.checksum !== "string" || !/^[a-f0-9]{32}$/.test(row.checksum))
          throw new DeletionError("DELETION_UNAVAILABLE", 503);
        seen.add(index);
      }
      if (seen.size !== batch.length) throw new DeletionError("DELETION_UNAVAILABLE", 503);
      for (const row of rows) cache.set(key(batch[row.snapshot_index]), { count: row.count, checksum: row.checksum });
    }
  }
  return {
    load,
    async read(entry: SnapshotScope): Promise<Snapshot> {
      await load([entry]);
      return cache.get(key(entry))!;
    },
  };
}
