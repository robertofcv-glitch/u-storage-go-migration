import type { KeyboardEvent } from "react";

/** Roving-focus keyboard behavior for small, permission-filtered tab lists. */
export function tabKeyboardNavigation(event: KeyboardEvent<HTMLElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'));
  const focused = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (focused < 0 || !tabs.length) return;
  event.preventDefault();
  const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
    (focused + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  tabs[index].focus();
  tabs[index].click();
}
