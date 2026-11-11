import { useId } from "react";
import type { GuidedStepId } from "./GuidedReviewSteps";

export type CommercialBlocker = { message: string; fieldId?: string; step?: GuidedStepId };

export function revealCommercialBlocker(blocker: CommercialBlocker) {
  if (blocker.step) document.dispatchEvent(new CustomEvent("commercial-reveal-step", { detail: blocker }));
  requestAnimationFrame(() => {
    const target = blocker.fieldId ? document.getElementById(blocker.fieldId) : null;
    if (!target) return;
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
    }
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    target.focus();
  });
}

/** Reasons are supplied by the owning action's existing guards, not new business rules. */
export function CommercialActionGuidance({ blockers, lang }: { blockers: Array<CommercialBlocker | false | null | undefined>; lang: "es" | "en" }) {
  const id = useId();
  const active = blockers.filter(Boolean) as CommercialBlocker[];
  if (!active.length) return null;
  return <div id={id} role="status" className="my-2 min-w-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
    <ul className="space-y-1">{active.map((blocker, index) => <li key={`${index}-${blocker.message}`}>
      {blocker.message}
      {(blocker.fieldId || blocker.step) && <button type="button" className="ml-2 underline underline-offset-2"
        onClick={() => revealCommercialBlocker(blocker)}>{lang === "es" ? "Ir al requisito" : "Go to requirement"}</button>}
    </li>)}</ul>
  </div>;
}

export function CommercialFieldError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id} className="mt-1 text-sm text-destructive">{message}</p> : null;
}
