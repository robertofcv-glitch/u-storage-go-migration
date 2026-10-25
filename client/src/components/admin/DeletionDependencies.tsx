import { useState } from "react";
import type { DeletionDependency } from "@shared/adminDeletion";
import { Button } from "@/components/ui/button";
import { deletionReturnPath } from "@/lib/adminDeletion";

export function dependencyHref(href: string, origin: string) {
  if (!/^\/admin\/dashboard\/(quotes|users|companies)\/[A-Za-z0-9_-]+$/.test(href)) return undefined;
  return `${href}?cleanupReturn=${encodeURIComponent(origin)}`;
}

export function DeletionDependencies({ dependencies, origin, es }: {
  dependencies: DeletionDependency[]; origin: string; es: boolean;
}) {
  const lang = es ? "es" : "en";
  const returnTo = deletionReturnPath(new URLSearchParams(window.location.search).get("cleanupReturn")) || origin;
  return <div className="space-y-4">
    {(["block", "effects", "retain"] as const).map(group => {
      const entries = dependencies.filter(entry => group === "effects"
        ? entry.disposition === "delete" || entry.disposition === "unlink" : entry.disposition === group);
      const title = group === "block" ? (es ? "Debe resolverse primero" : "Must resolve first")
        : group === "effects" ? (es ? "Se eliminará o desvinculará" : "Will be deleted or unlinked")
        : (es ? "Se conservará" : "Will remain");
      return <section key={group} className="space-y-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {entries.length ? <DependencyPage key={JSON.stringify(entries)} entries={entries} es={es} lang={lang} origin={returnTo} />
          : <p className="text-sm text-muted-foreground">{es ? "Sin registros reportados." : "No records reported."}</p>}
      </section>;
    })}
  </div>;
}

function DependencyPage({ entries, es, lang, origin }: {
  entries: DeletionDependency[]; es: boolean; lang: "es" | "en"; origin: string;
}) {
  const [visible, setVisible] = useState(10);
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">{es ? "Relaciones mostradas" : "Relationships shown"}: {Math.min(visible, entries.length)} / {entries.length}</p>
    {entries.slice(0, visible).map(entry => <DependencyEntry key={entry.key} entry={entry} es={es} lang={lang} origin={origin} />)}
    {visible < entries.length && <Button type="button" variant="outline" size="sm" onClick={() => setVisible(n => n + 10)}>
      {es ? "Ver más relaciones — aún hay registros" : "Show more relationships — records remain"}
    </Button>}
  </div>;
}

function DependencyEntry({ entry, es, lang, origin }: {
  entry: DeletionDependency; es: boolean; lang: "es" | "en"; origin: string;
}) {
  const [visible, setVisible] = useState(10);
  return <div className="rounded-md border p-3 text-sm">
    <p className="font-medium">{entry.label[lang]}{entry.count != null ? ` · ${entry.count}` : ""}</p>
    <p className="mt-1 text-muted-foreground">{entry.reason[lang]}</p>
    {!!entry.records.length && <>
      <p className="mt-2 text-xs">{es ? "Registros mostrados" : "Records shown"}: {Math.min(visible, entry.records.length)} / {entry.count ?? entry.records.length}</p>
      <ul className="mt-1 space-y-1 break-words">{entry.records.slice(0, visible).map((record, index) => {
        const href = record.href && dependencyHref(record.href, origin);
        return <li key={`${record.id}:${index}`}>{href
          ? <a href={href} className="text-primary underline underline-offset-2">{record.label}</a> : record.label}</li>;
      })}</ul>
      {visible < entry.records.length && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setVisible(n => n + 10)}>
        {es ? "Ver más registros" : "Show more records"}
      </Button>}
    </>}
  </div>;
}
