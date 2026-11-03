import { createContext, useContext, useState, type ReactNode, type RefCallback } from "react";

type SlotContextValue = { slot: HTMLDivElement | null; setSlot: RefCallback<HTMLDivElement> };
const CommercialActionSlotContext = createContext<SlotContextValue | null>(null);

export function CommercialActionSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return <CommercialActionSlotContext.Provider value={{ slot, setSlot }}>{children}</CommercialActionSlotContext.Provider>;
}

export function CommercialActionSlotMount() {
  const context = useContext(CommercialActionSlotContext);
  if (!context) throw new Error("CommercialActionSlotMount must be inside its provider");
  return <div ref={context.setSlot} data-testid="commercial-forward-action-slot" className="flex min-w-0 flex-wrap gap-2" />;
}

export function useCommercialActionSlot() {
  return useContext(CommercialActionSlotContext)?.slot || null;
}
