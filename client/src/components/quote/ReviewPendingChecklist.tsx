import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Circle } from "lucide-react";
import type { GuidedStep } from "./GuidedReviewSteps";

const sections = [
  ["contact", "Cliente", "Customer"], ["route", "Ruta y bodega", "Route and storage"],
  ["inventory", "Inventario y adicionales", "Inventory & add-ons"], ["estimate", "Estimación", "Estimate"],
  ["allocation", "Asignación", "Allocation"], ["price", "Precio y fecha", "Price & date"],
  ["delivery", "Vista previa y envío", "Preview & send"],
] as const;

/** A read projection only: opening, expanding and scrolling never checks anything. */
export function ReviewPendingChecklist({ quoteId, lang, steps, onNavigate }: { quoteId: string; lang: "es" | "en"; steps: GuidedStep[]; onNavigate?: () => void }) {
  const review = useQuery<{ checklist?: Record<string, boolean>; checkEvidence?: Record<string, { actorId?: string; at?: string }> }>({
    queryKey: [`/api/admin/quotes/${quoteId}/final-review`],
    queryFn: async () => {
      const response = await fetch(`/api/admin/quotes/${quoteId}/final-review`, { credentials: "include" });
      if (!response.ok) throw new Error("Review checklist unavailable");
      return response.json();
    },
  });
  const es = lang === "es", pending = steps.filter(step => !step.complete).length;
  return <aside aria-label={es ? "Pendientes de revisión" : "Pending review checks"}
    className="sticky top-2 z-20 rounded-xl border border-[#4e2069]/20 bg-[#fffdfa]/95 p-3 shadow-sm backdrop-blur">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
      <span aria-live="polite">{review.isLoading ? (es ? "Cargando revisión…" : "Loading review…")
        : review.isError ? (es ? "Revisión no verificable" : "Review unavailable")
        : `${pending} ${es ? "secciones pendientes" : "pending sections"}`}</span>
       <a className="text-[#4e2069] underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
         href="#guided-review-checks" onClick={event => {
           if (!onNavigate) return;
           event.preventDefault();
           onNavigate();
           requestAnimationFrame(() => document.getElementById("guided-review-checks")?.scrollIntoView({ behavior: "smooth", block: "start" }));
         }}>{es ? "Marcar y guardar revisión" : "Check and save review"}</a>
    </div>
    {review.isError ? <button className="mt-2 text-xs underline" onClick={() => review.refetch()}>{es ? "Reintentar" : "Retry"}</button>
      : <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">{sections.map(([key, spanish, english]) => {
        const step = steps.find(step => step.id === key);
        const checked = !!step?.complete, evidence = step?.evidence;
        return <li key={key} className={`inline-flex items-center gap-1 ${checked ? "text-emerald-800" : "text-[#745321]"}`}>
          {checked ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : <Circle className="h-3 w-3" aria-hidden="true" />}
          <span>{es ? spanish : english}</span>
          <span className="sr-only">{checked ? `${es ? "Revisado" : "Reviewed"} ${evidence?.actorName || evidence?.actorId || ""} ${evidence?.checkedAt || evidence?.reviewedAt || evidence?.at || ""}` : es ? "Pendiente" : "Pending"}</span>
        </li>;
      })}</ul>}
  </aside>;
}
