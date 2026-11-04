import { z } from "zod";

export const reviewInventoryItem = z.object({
  id: z.string().min(1).max(150),
  name: z.string().min(1).max(300).refine(name => !!name.trim(), "Item name cannot be blank"),
  category: z.string().max(200), room: z.string().max(200),
  quantity: z.number().int().min(1).max(100000),
  notes: z.string().max(2000).nullable().optional(),
}).strict();
export const reviewInventoryReply = z.object({
  message: z.string().trim().min(1).max(10000),
  additions: z.array(reviewInventoryItem.omit({ id: true })).max(2000),
  updates: z.array(reviewInventoryItem).max(2000),
  removals: z.array(z.string().min(1)).max(2000),
}).strict();

const normalized = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** Duplicate descriptions need explicit room/identity selection, not model confidence. */
export function ambiguousReviewTargets(items: z.infer<typeof reviewInventoryItem>[], raw: unknown, message: string) {
  const reply = reviewInventoryReply.parse(raw);
  const touched = new Set([...reply.removals, ...reply.updates.map(item => item.id)]);
  const text = normalized(message);
  return items.filter(item => {
    if (!touched.has(item.id)) return false;
    const peers = items.filter(other => normalized(other.name) === normalized(item.name));
    if (peers.length < 2 || text.split(/\s+/).includes(item.id.toLowerCase())) return false;
    if (/\b(all|every|todos|todas|ambos|ambas)\b/.test(text) && peers.every(peer => touched.has(peer.id))) return false;
    const room = normalized(item.room);
    return !room || !text.includes(room) || peers.filter(peer => normalized(peer.room) === room).length !== 1;
  });
}

/** Validate the whole transaction before applying anything. IDs, never names, identify edits. */
export function applyReviewInventoryReply(items: z.infer<typeof reviewInventoryItem>[], raw: unknown,
  makeId: () => string) {
  const reply = reviewInventoryReply.parse(raw);
  const known = new Set(items.map(item => item.id));
  const touched = [...reply.removals, ...reply.updates.map(item => item.id)];
  if (known.size !== items.length || new Set(touched).size !== touched.length ||
    touched.some(id => !known.has(id))) throw new Error("Inventory changes could not be matched; please clarify.");
  const updates = new Map(reply.updates.map(item => [item.id, item]));
  const result = items.filter(item => !reply.removals.includes(item.id)).map(item =>
    updates.has(item.id) ? { ...item, ...updates.get(item.id) } : item);
  result.push(...reply.additions.map(item => ({ ...item, id: makeId() })));
  if (result.length > 2000) throw new Error("Inventory is too large.");
  return { message: reply.message, items: result };
}
