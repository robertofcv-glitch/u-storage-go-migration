import { LayoutGrid, List } from "lucide-react";
import type { ReactNode, CSSProperties } from "react";
import { Button } from "@/components/ui/button";

export function WorkspaceViewToggle({ view, onChange, lang }: {
  view: "list" | "board";
  onChange: (view: "list" | "board") => void;
  lang: "en" | "es";
}) {
  return <div className="inline-flex rounded-lg border bg-card p-0.5" role="group" aria-label={lang === "es" ? "Cambiar presentación" : "Change presentation"}>
    <Button type="button" size="sm" className="h-8 px-2" variant={view === "board" ? "default" : "ghost"} onClick={() => onChange("board")} aria-pressed={view === "board"}><LayoutGrid className="mr-1.5 h-4 w-4" />Kanban</Button>
    <Button type="button" size="sm" className="h-8 px-2" variant={view === "list" ? "default" : "ghost"} onClick={() => onChange("list")} aria-pressed={view === "list"}><List className="mr-1.5 h-4 w-4" />{lang === "es" ? "Lista" : "List"}</Button>
  </div>;
}

export function WorkspaceRecordHeader({ as = "header", className, children }: {
  as?: "header" | "div";
  className: string;
  children: ReactNode;
}) {
  const Element = as;
  return <Element className={className}>{children}</Element>;
}

export function WorkspaceTableShell({ className, ariaLabel, children, tabIndex }: {
  className: string;
  ariaLabel: string;
  children: ReactNode;
  tabIndex?: number;
}) {
  return <section className={className} aria-label={ariaLabel} tabIndex={tabIndex}>{children}</section>;
}

/** Scroll and focus containment shared by record tables, not their columns or data. */
export function WorkspaceTableViewport({ children, ariaLabel, className = "", tableClassName }: {
  children: ReactNode; ariaLabel: string; className?: string; tableClassName: string;
}) {
  return <div className={`min-h-0 w-full min-w-0 flex-1 overflow-auto overscroll-contain rounded-lg border border-[#4e2069]/15 bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069] focus-visible:ring-offset-2 ${className}`}
    role="region" tabIndex={0} aria-label={ariaLabel}>
    <table className={tableClassName}>{children}</table>
  </div>;
}

/** Shared read-only column frame; stage resolution and actions remain with adapters. */
export function WorkspaceBoardColumn({ id, title, count, countLabel, color, children }: {
  id: string; title: string; count: number; countLabel: string; color: string; children: ReactNode;
}) {
  const tint: CSSProperties = { color, backgroundColor: `${color}18` };
  return <section aria-labelledby={id}
    className="sales-kanban-column flex w-[min(84vw,312px)] shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-[#4e2069]/15 bg-[#f7f4f8] shadow-[0_2px_10px_rgba(36,21,46,0.035)] sm:w-[304px]">
    <header className="flex min-h-[62px] shrink-0 items-center justify-between gap-3 border-b border-[#4e2069]/10 border-t-[3px] bg-card px-3.5 py-2.5" style={{ borderTopColor: color }}>
      <h3 id={id} className="min-w-0 break-words text-sm font-bold leading-snug text-[#24152e]">{title}</h3>
      <span className="shrink-0 rounded-full px-2 py-1 font-mono text-[11px] font-semibold tabular-nums" style={tint} aria-label={countLabel}>{count}</span>
    </header>
    <div className="sales-kanban-cards relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-y-contain p-2.5 [&>*]:shrink-0"
      tabIndex={0} role="region" aria-labelledby={id}>{children}</div>
  </section>;
}

export function WorkspaceBoardShell({ className, ariaLabel, children, tabIndex, role }: {
  className: string;
  ariaLabel: string;
  children: ReactNode;
  tabIndex?: number;
  role?: "region";
}) {
  return <section className={className} aria-label={ariaLabel} tabIndex={tabIndex} role={role}>{children}</section>;
}

export type WorkspaceTab = "stage" | "details" | "activity" | "finance";

export function WorkspaceSectionNav({ active, onChange, lang, labels, className = "", stageCaption, variant = "underline", panelPrefix, ariaLabel }: {
  active: WorkspaceTab;
  onChange: (tab: WorkspaceTab) => void;
  lang: "en" | "es";
  labels?: Partial<Record<WorkspaceTab, string>>;
  className?: string;
  stageCaption?: string;
  variant?: "underline" | "cards";
  panelPrefix?: string;
  ariaLabel?: string;
}) {
  const items: { id: WorkspaceTab; en: string; es: string }[] = [
    { id: "stage", en: "Stage workspace", es: "Espacio de etapa" },
    { id: "details", en: "All details", es: "Todos los detalles" },
    { id: "activity", en: "Activity & history", es: "Actividad e historial" },
    { id: "finance", en: "Offers & payments", es: "Ofertas y pagos" },
  ];
  return <nav aria-label={ariaLabel || (lang === "es" ? "Espacios del expediente" : "Record workspaces")} className={`${variant === "cards" ? "min-w-0" : "flex min-w-0 gap-1 overflow-x-auto border-b border-[#4e2069]/15"} ${className}`} role="tablist">
    {items.map(item => <button key={item.id} id={panelPrefix ? `${panelPrefix}-tab-${item.id}` : undefined} data-quote-tab={variant === "cards" ? item.id : undefined} type="button" role="tab" tabIndex={active === item.id ? 0 : -1} aria-selected={active === item.id} aria-controls={panelPrefix ? `${panelPrefix}-${item.id}` : undefined}
      onKeyDown={event => {
        const current = items.findIndex(candidate => candidate.id === item.id);
        const next = event.key === "ArrowRight" ? (current + 1) % items.length
          : event.key === "ArrowLeft" ? (current + items.length - 1) % items.length
            : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
        if (next >= 0) {
          event.preventDefault();
          onChange(items[next].id);
          const target = event.currentTarget.parentElement?.querySelector(`[data-workspace-tab="${items[next].id}"]`) as HTMLButtonElement | null;
          target?.focus();
          target?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }}
      data-workspace-tab={item.id}
      onClick={event => { onChange(item.id); event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}
      className={variant === "cards"
        ? `min-h-10 min-w-0 shrink-0 whitespace-normal break-words rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6c00] ${active === item.id ? "bg-white text-[#351d3d] shadow-sm" : "text-[#6d6075] hover:bg-white/70"}`
        : `min-h-11 shrink-0 border-b-2 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4e2069] ${active === item.id ? "border-[#b85631] text-[#351d3d]" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
      <span className={variant === "cards" ? "block" : ""}>{labels?.[item.id] || item[lang]}</span>{item.id === "stage" && stageCaption && <span className="mt-0.5 block text-xs font-normal leading-snug">{stageCaption}</span>}
    </button>)}
  </nav>;
}
