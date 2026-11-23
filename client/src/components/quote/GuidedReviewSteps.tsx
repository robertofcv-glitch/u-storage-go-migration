import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, CircleCheck } from "lucide-react";

type Lang = "es" | "en";
export type GuidedStepId = "contact" | "route" | "inventory" | "estimate" | "allocation" | "price" | "delivery";
export type GuidedEvidence = {
  actorId?: string | null;
  actorName?: string | null;
  at?: string | null;
  checkedAt?: string | null;
  reviewedAt?: string | null;
};
export type GuidedStep = { id: GuidedStepId; complete: boolean; evidence?: GuidedEvidence | null; summary?: string };

const definitions: Array<{ id: GuidedStepId; es: string; en: string; esSummary: string; enSummary: string }> = [
  { id: "contact", es: "Cliente", en: "Customer", esSummary: "Revisa y confirma los datos guardados del cliente.", enSummary: "Review and confirm the saved customer details." },
  { id: "route", es: "Ruta y bodega", en: "Route & storage", esSummary: "Revisa direcciones, accesos y sucursales aplicables.", enSummary: "Review addresses, access, and relevant branches." },
  { id: "inventory", es: "Inventario y adicionales", en: "Inventory & add-ons", esSummary: "Alinea la lista, la conversación y el alcance adicional.", enSummary: "Align the item list, conversation, and add-on scope." },
  { id: "estimate", es: "Estimación", en: "Estimate", esSummary: "Revisa el rango, recalcula si cambia el alcance y confirma la estimación.", enSummary: "Review the range, recalculate when scope changes, then confirm the estimate." },
  { id: "allocation", es: "Asignación", en: "Allocation", esSummary: "Confirma una selección aceptada o la asignación manual con una nota.", enSummary: "Confirm an accepted selection or manual assignment with a note." },
  { id: "price", es: "Precio y fecha", en: "Price & date", esSummary: "Compara la solicitud y el rango preliminar; confirma el total final y la cita.", enSummary: "Compare the request and preliminary range; confirm the final total and appointment." },
  { id: "delivery", es: "Vista previa y envío", en: "Preview & send", esSummary: "Verifica la revisión congelada antes de enviarla.", enSummary: "Verify the frozen revision before sending." },
];

export function GuidedReviewSteps({ lang, steps, children, resetKey, stepIds, stepOverrides, progressLabel, heading, eyebrow }: {
  lang: Lang; steps: GuidedStep[]; children: (id: GuidedStepId) => ReactNode; resetKey?: string;
  stepIds?: GuidedStepId[];
  stepOverrides?: Partial<Record<GuidedStepId, { es?: string; en?: string; esSummary?: string; enSummary?: string }>>;
  progressLabel?: string;
  heading?: string;
  eyebrow?: string;
}) {
  const es = lang === "es";
  const renderedDefinitions = useMemo(() => (stepIds || definitions.map(item => item.id))
    .map(id => definitions.find(item => item.id === id))
    .filter((item): item is typeof definitions[number] => !!item), [stepIds]);
  const firstPending = renderedDefinitions.findIndex(definition => !steps.find(step => step.id === definition.id)?.complete);
  const pendingIndex = firstPending < 0 ? steps.length : firstPending;
  const initialId = renderedDefinitions[pendingIndex]?.id || renderedDefinitions[renderedDefinitions.length - 1]?.id || "delivery";
  const [openId, setOpenId] = useState<GuidedStepId | null>(initialId);
  const [visited, setVisited] = useState<Set<GuidedStepId>>(() => new Set([initialId]));
  const previousResetKey = useRef(resetKey);
  const userSelected = useRef(false);
  useEffect(() => {
    const reveal = (event: Event) => {
      const { step, fieldId } = (event as CustomEvent<{ step?: GuidedStepId; fieldId?: string }>).detail || {};
      if (!step || !renderedDefinitions.some(item => item.id === step)) return;
      userSelected.current = true;
      setVisited(current => new Set([...current, step]));
      setOpenId(step);
      requestAnimationFrame(() => {
        // Newly visited sections mount after the initial reveal event. Let their
        // owning editor open before focusing the requested field.
        document.dispatchEvent(new CustomEvent("commercial-field-request", { detail: { fieldId } }));
        requestAnimationFrame(() => {
        const target = (fieldId ? document.getElementById(fieldId) : null) ||
          document.querySelector<HTMLElement>(`[data-testid="guided-step-${step}"]`);
        for (let parent = target?.parentElement; parent; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
        }
        target?.scrollIntoView({ block: "center" });
        target?.focus();
        });
      });
    };
    document.addEventListener("commercial-reveal-step", reveal);
    return () => document.removeEventListener("commercial-reveal-step", reveal);
  }, [renderedDefinitions]);
  useEffect(() => {
    const nextId = renderedDefinitions[pendingIndex]?.id || renderedDefinitions[renderedDefinitions.length - 1]?.id || "delivery";
    if (previousResetKey.current !== resetKey) {
      previousResetKey.current = resetKey;
      userSelected.current = false;
      setOpenId(nextId);
      setVisited(new Set([nextId]));
    } else if (!userSelected.current) {
      setOpenId(nextId);
      setVisited(current => new Set([...current, nextId]));
    }
  }, [resetKey, pendingIndex, renderedDefinitions]);
  const done = renderedDefinitions.filter(definition => steps.find(step => step.id === definition.id)?.complete).length;
  const dateLabel = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(es ? "es-MX" : "en-US", { dateStyle: "short", timeStyle: "short" })
    : es ? "hora no disponible" : "time unavailable";

  return <section id="guided-review-checks" data-testid="guided-review-steps" className="w-full min-w-0 space-y-4">
    <header className="rounded-xl border border-[#4e2069]/20 bg-[#f7f1f8] p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-[#ff6c00]">{eyebrow || (es ? "En revisión" : "Under review")}</p>
          <h2 className="mt-1 text-xl font-semibold text-[#24152e]">{heading || (es ? "Una ruta clara hasta la oferta final" : "A clear path to the final offer")}</h2>
        </div>
        <p data-testid="guided-review-progress" className="font-mono text-sm font-semibold tabular-nums text-[#4e2069]">{done} {es ? "de" : "of"} {renderedDefinitions.length}{progressLabel ? ` ${progressLabel}` : ""}</p>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/80"><div className="h-full rounded-full bg-[#ff6c00] transition-[width] duration-300" style={{ width: `${renderedDefinitions.length ? (done / renderedDefinitions.length) * 100 : 0}%` }} /></div>
    </header>
    <ol className="w-full min-w-0 space-y-2">
      {renderedDefinitions.map((baseDefinition, index) => {
        const definition = { ...baseDefinition, ...stepOverrides?.[baseDefinition.id] };
        const step = steps.find(item => item.id === definition.id) || { id: definition.id, complete: false };
        const open = openId === definition.id;
        const evidence = step.evidence;
        const actor = evidence?.actorName || evidence?.actorId;
        const at = evidence?.checkedAt || evidence?.reviewedAt || evidence?.at;
        const status = step.complete
          ? `${es ? "Listo" : "Done"}${actor ? ` · ${actor}` : ""}${at ? ` · ${dateLabel(at)}` : ""}`
          : es ? "Pendiente" : "Pending";
        return <li key={definition.id} className={`min-w-0 overflow-hidden rounded-xl border bg-[#fffdfa] ${open ? "border-[#4e2069]/35 shadow-sm" : "border-[#d9d0df]"}`}>
          <button type="button" id={`guided-step-${definition.id}`} aria-expanded={open} data-testid={`guided-step-${definition.id}`} onClick={() => {
            userSelected.current = true;
            setVisited(current => new Set([...current, definition.id]));
            setOpenId(open ? null : definition.id);
          }}
            className="flex w-full min-w-0 items-start gap-3 p-4 text-left sm:items-center sm:gap-4">
            <span className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${step.complete ? "bg-[#e8f2eb] text-[#286044]" : "bg-[#f3eef3] text-[#4e2069]"}`}>
              {String(index + 1).padStart(2, "0")}
              {step.complete && <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#286044] text-white"><Check className="h-2.5 w-2.5" /></span>}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-[#24152e]">{es ? definition.es : definition.en}</span>
                <span className={`text-xs font-medium ${step.complete ? "text-[#286044]" : "text-[#765c34]"}`}>{status}</span>
              </span>
                <span className="mt-1 block text-xs text-[#6d6075]">{step.summary || (es ? definition.esSummary : definition.enSummary)}</span>
            </span>
            <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-[#6d6075] transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {visited.has(definition.id) && <div hidden={!open} className="min-w-0 border-t border-[#eee7ef] px-4 pb-4 pt-4 sm:pl-16">{children(definition.id)}</div>}
          {!open && step.complete && !actor && <span className="sr-only">{es ? "Completado" : "Completed"}</span>}
        </li>;
      })}
    </ol>
    <p className="flex items-center gap-2 text-xs text-[#6d6075]"><CircleCheck className="h-3.5 w-3.5 text-[#286044]" />{es ? "El estado se basa en evidencia del servidor; abrir un paso no lo completa." : "Status comes from server evidence; opening a step does not complete it."}</p>
  </section>;
}
