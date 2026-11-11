import { useEffect, useState } from "react";
import { MapPin, PencilLine, Warehouse, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type RouteAddressSummaryProps = {
  lang: "es" | "en";
  fromAddress: string;
  toAddress: string;
  storageName?: string;
  storageAddress?: string;
  originAccess: string;
  destinationAccess: string;
  disabled: boolean;
  onAccessChange: (key: "originAccess" | "destinationAccess", value: string) => void;
  onCancelAccess: () => void;
};

const copy = {
  es: {
    origin: "Origen",
    destination: "Destino",
    storage: "Almacenamiento vinculado",
    access: "Notas de acceso",
    originAccess: "Acceso en origen",
    destinationAccess: "Acceso en destino",
    edit: "Editar accesos",
    cancel: "Cancelar",
    noNotes: "Sin notas de acceso",
    editLabel: "Editar notas de acceso de origen y destino",
    cancelLabel: "Cancelar edición de notas de acceso",
  },
  en: {
    origin: "Origin",
    destination: "Destination",
    storage: "Linked storage",
    access: "Access notes",
    originAccess: "Origin access",
    destinationAccess: "Destination access",
    edit: "Edit access",
    cancel: "Cancel",
    noNotes: "No access notes",
    editLabel: "Edit origin and destination access notes",
    cancelLabel: "Cancel access notes editing",
  },
};

export function RouteAddressSummary({
  lang,
  fromAddress,
  toAddress,
  storageName,
  storageAddress,
  originAccess,
  destinationAccess,
  disabled,
  onAccessChange,
  onCancelAccess,
}: RouteAddressSummaryProps) {
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const reveal = (event: Event) => {
      const fieldId = (event as CustomEvent).detail?.fieldId;
      if (fieldId === "route-origin-access" || fieldId === "route-destination-access") setEditing(true);
    };
    document.addEventListener("commercial-reveal-step", reveal);
    return () => document.removeEventListener("commercial-reveal-step", reveal);
  }, []);
  const text = copy[lang];
  const hasStorage = Boolean(storageName?.trim() || storageAddress?.trim());

  const closeEditor = () => {
    onCancelAccess();
    setEditing(false);
  };

  return (
    <section aria-label={lang === "es" ? "Resumen de ruta" : "Route summary"} className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-md border border-border/70 bg-muted/30 px-3 py-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>{text.origin}</span>
          </div>
          <p className="break-words text-sm leading-5 text-foreground">{fromAddress || "—"}</p>
        </div>

        <div className="min-w-0 rounded-md border border-border/70 bg-muted/30 px-3 py-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>{text.destination}</span>
          </div>
          <p className="break-words text-sm leading-5 text-foreground">{toAddress || "—"}</p>
        </div>
      </div>

      {hasStorage && (
        <div className="flex min-w-0 items-start gap-2 rounded-md border border-border/70 px-3 py-2.5">
          <Warehouse aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{text.storage}</p>
            {storageName?.trim() && <p className="mt-1 break-words text-sm font-medium text-foreground">{storageName}</p>}
            {storageAddress?.trim() && <p className="break-words text-sm leading-5 text-muted-foreground">{storageAddress}</p>}
          </div>
        </div>
      )}

      <div className="border-t border-border/60 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">{text.access}</h3>
          {editing ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={closeEditor}
              aria-label={text.cancelLabel}
              className="h-8 gap-1.5 px-2"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
              {text.cancel}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => setEditing(true)}
              aria-label={text.editLabel}
              className="h-8 gap-1.5 px-2.5"
            >
              <PencilLine aria-hidden="true" className="h-3.5 w-3.5" />
              {text.edit}
            </Button>
          )}
        </div>

        {editing ? (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="route-origin-access">{text.originAccess}</Label>
              <Textarea
                id="route-origin-access"
                aria-label={text.originAccess}
                value={originAccess}
                onChange={event => onAccessChange("originAccess", event.target.value)}
                disabled={disabled}
                rows={2}
                className="min-h-20 resize-y"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="route-destination-access">{text.destinationAccess}</Label>
              <Textarea
                id="route-destination-access"
                aria-label={text.destinationAccess}
                value={destinationAccess}
                onChange={event => onAccessChange("destinationAccess", event.target.value)}
                disabled={disabled}
                rows={2}
                className="min-h-20 resize-y"
              />
            </div>
          </div>
        ) : (
          <div className="mt-2 grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
            {originAccess.trim() ? (
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{text.originAccess}</p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-5 text-foreground">{originAccess}</p>
              </div>
            ) : null}
            {destinationAccess.trim() ? (
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">{text.destinationAccess}</p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-5 text-foreground">{destinationAccess}</p>
              </div>
            ) : null}
            {!originAccess.trim() && !destinationAccess.trim() && (
              <p className="text-sm text-muted-foreground">{text.noNotes}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
