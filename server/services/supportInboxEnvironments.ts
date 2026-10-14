import type { PoolClient } from "pg";

/** Relatedness never comes from arbitrary email headers, addresses or subjects.
 * Resolve only within the authoritative Gmail ticket. Recompute inherited
 * sources after out-of-order intake; mixed threads are not split or guessed. */
export async function reconcileTicketEnvironments(client: PoolClient, ticketId: string) {
  const { rows } = await client.query(`SELECT id,rfc_message_id,parent_rfc_id,"references",direction,
    source_environment,environment_inherited FROM support_email_messages WHERE ticket_id=$1 ORDER BY created_at,id LIMIT 1000`, [ticketId]);
  const { rows: [ticket] } = await client.query("SELECT classified_environment FROM support_tickets WHERE id=$1", [ticketId]);
  const known = rows.filter(x => !x.environment_inherited && x.source_environment !== "unclassified");
  const sources = [...new Set(known.map(x => x.source_environment))];
  const resolved = new Map(known.map(x => [x.rfc_message_id, x.source_environment]));
  for (let pass = 0; pass < 30; pass++) {
    let changed = false;
    for (const message of rows) {
      if (message.direction !== "inbound" || (!message.environment_inherited && message.source_environment !== "unclassified")) continue;
      const references = [message.parent_rfc_id, ...[...(message.references ?? [])].reverse()];
      const parent = references.find(ref => resolved.has(ref));
      const environment = (parent ? resolved.get(parent) : undefined) ?? ticket?.classified_environment ??
        (sources.length === 1 ? sources[0] : "unclassified");
      if (environment !== "unclassified" && resolved.get(message.rfc_message_id) !== environment) {
        resolved.set(message.rfc_message_id, environment); changed = true;
      }
      if (message.source_environment !== environment) {
        await client.query("UPDATE support_email_messages SET source_environment=$2,environment_inherited=true WHERE id=$1",
          [message.id, environment]);
        message.source_environment = environment; message.environment_inherited = true;
      }
    }
    if (!changed) break;
  }
}
