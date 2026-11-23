import { useMemo } from "react";
import { InventoryChat } from "./InventoryChat";

/** Chat and list both edit the parent's version-bound draft; never keep a second inventory. */
export function ReviewInventoryConversation({ quoteId, serviceId, version, items, onChange, onBusyChange }: {
  quoteId: string; serviceId?: string; version: number; items: any[];
  onChange: (items: any[]) => void; onBusyChange: (busy: boolean) => void;
}) {
  const chatItems = useMemo(() => items.map(item => ({
    id: item.id, name: item.itemName, category: item.category || "other",
    room: item.room || "", quantity: item.quantity, notes: item.notes ?? null,
  })), [items]);
  return <InventoryChat key={serviceId || quoteId} review={{ quoteId, version, ...(serviceId ? { serviceId } : {}) }} externalItems={chatItems}
    onBusyChange={onBusyChange} onComplete={() => {}} onItemsChange={next => onChange(next.map(item => {
      const old = items.find(previous => previous.id === item.id);
      return { ...old, id: item.id, quoteId, itemName: item.name,
        category: old && item.category === (old.category || "other") ? old.category : item.category,
        room: old && item.room === (old.room || "") ? old.room : item.room,
        quantity: item.quantity, notes: item.notes ?? null };
    }))} />;
}
