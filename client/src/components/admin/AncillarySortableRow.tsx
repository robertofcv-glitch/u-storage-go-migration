import { useEffect, useState } from "react";
import { formatQuantity, formatAmount } from "@shared/numberPresentation";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import type { AncillaryService } from "./AncillaryServices";
import { Badge } from "@/components/ui/badge";

type SortableServiceRowProps = {
  item: AncillaryService;
  isSpanish: boolean;
  editing: boolean;
  disabled: boolean;
  editDisabled: boolean;
  dropPosition: "before" | "after" | null;
  onEdit: (item: AncillaryService) => void;
};

export function SortableServiceRow({ item, isSpanish, editing, disabled, editDisabled, dropPosition, onEdit }: SortableServiceRowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled,
  });
  const [reduceMotion, setReduceMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReduceMotion(media.matches);
    updatePreference();
    media.addEventListener("change", updatePreference);
    return () => media.removeEventListener("change", updatePreference);
  }, []);
  const name = isSpanish ? item.nameEs || item.name : item.name;
  const dragLabel = isSpanish ? `Arrastrar para reordenar ${name}` : `Drag to reorder ${name}`;
  const style = {
    transform: CSS.Transform.toString(transform),
    transition: reduceMotion ? "none" : transition,
    zIndex: isDragging ? 2 : undefined,
  };
  const insertionLine = dropPosition
    ? `relative before:absolute before:left-9 before:right-0 before:z-10 before:h-0.5 before:rounded-full before:bg-[#ff6c00] before:content-[''] ${dropPosition === "before" ? "before:top-[-5px]" : "before:bottom-[-5px]"}`
    : "";

  return <div
    ref={setNodeRef}
    style={style}
    data-testid="ancillary-service-row"
    data-service-id={item.id}
    data-dragging={isDragging || undefined}
    data-drop-position={dropPosition}
    className={`group flex items-center gap-2 rounded-xl transition-[transform,opacity] duration-200 motion-reduce:transition-none ${insertionLine} ${isDragging ? "relative opacity-90 ring-1 ring-[#4e2069]/20 shadow-lg" : ""}`}
  >
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      disabled={disabled}
      aria-label={dragLabel}
      aria-describedby="ancillary-reorder-help ancillary-reorder-keyboard-help"
      className={`flex h-11 w-9 shrink-0 touch-none items-center justify-center rounded-lg border border-transparent text-[#85758c] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00] focus-visible:ring-offset-2 ${disabled ? "cursor-not-allowed opacity-40" : "cursor-grab hover:border-[#ddd4e2] hover:bg-[#f7f1f8] hover:text-[#4e2069] active:cursor-grabbing"}`}
    >
      <GripVertical className="h-5 w-5" aria-hidden="true" />
    </button>
    <button
      type="button"
      onClick={() => onEdit(item)}
      disabled={editDisabled}
      className={`min-w-0 flex-1 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${editing ? "border-[#4e2069] bg-[#f7f1f8]" : "border-[#ddd4e2] bg-white hover:bg-[#fbf9fc]"}`}
    >
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{name}</span>
        {item.active && item.customerVisible
          ? <Badge className="bg-emerald-700">{isSpanish ? "Activo" : "Active"}</Badge>
          : <Badge variant="secondary">{isSpanish ? "No Activo" : "Inactive"}</Badge>}
      </span>
      <span className="mt-1 block text-xs text-[#6d6075]">
        {item.pricingMode === "fixed" ? `${item.currency} ${formatAmount(item.fixedAmount, isSpanish ? "es" : "en")}`
          : item.pricingMode === "percentage" ? `${formatQuantity(item.percentageRate)}%`
            : item.pricingMode === "catalog" ? (isSpanish ? "Catálogo" : "Catalog")
              : isSpanish ? "Pendiente / a solicitud" : "Pending / by request"} · #{item.sortOrder}
      </span>
    </button>
  </div>;
}
