import { useState } from "react";
import { Building2, Search, X } from "lucide-react";
import type { UStorageBranch } from "@/components/ui/address-autocomplete";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface ServiceBranchPickerProps {
  endpoint: "from" | "to";
  branches: UStorageBranch[];
  loading: boolean;
  failed: boolean;
  disabled: boolean;
  lang: "es" | "en";
  onRetry: () => void;
  onSelect: (branch: UStorageBranch) => void;
}

export function ServiceBranchPicker({
  endpoint,
  branches,
  loading,
  failed,
  disabled,
  lang,
  onRetry,
  onSelect,
}: ServiceBranchPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const es = lang === "es";
  const text = (spanish: string, english: string) => es ? spanish : english;
  const panelId = `service-branch-panel-${endpoint}`;
  const searchId = `service-branch-search-${endpoint}`;
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const filteredBranches = branches.filter(branch =>
    [branch.name, branch.address, branch.region || ""]
      .some(value => value.toLocaleLowerCase().includes(normalizedSearch)),
  );

  const selectBranch = (branch: UStorageBranch) => {
    // Permission may be revoked while the picker is open.
    if (disabled) return;
    onSelect(branch);
    setOpen(false);
    setSearch("");
  };

  return (
    <div className="mt-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid={`service-branch-browse-${endpoint}`}
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setOpen(value => !value);
          setSearch("");
        }}
      >
        <Building2 aria-hidden="true" className="h-4 w-4" />
        {text("Elegir sucursal", "Choose branch")}
      </Button>

      {open && (
        <section
          id={panelId}
          aria-label={text("Sucursales oficiales", "Official branches")}
          className="mt-2 rounded-lg border border-border bg-card p-3 shadow-sm"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-foreground">
              {text("Sucursales oficiales", "Official branches")}
            </p>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 min-h-9"
              aria-label={text("Cerrar selector de sucursal", "Close branch picker")}
              onClick={() => setOpen(false)}
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>

          <label htmlFor={searchId} className="mb-1.5 block text-sm font-medium text-foreground">
            {text("Buscar por sucursal, dirección o región", "Search by branch, address, or region")}
          </label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id={searchId}
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder={text("Nombre, dirección o región", "Name, address, or region")}
              disabled={disabled}
              className="min-h-10 pl-9"
            />
          </div>

          <div className="mt-3 max-h-64 space-y-1 overflow-y-auto" aria-live="polite">
            {loading ? (
              <p role="status" className="rounded-md bg-muted/50 px-3 py-3 text-sm text-muted-foreground">
                {text("Cargando sucursales oficiales…", "Loading official branches…")}
              </p>
            ) : failed ? (
              <div role="alert" className="rounded-md border border-destructive/25 bg-destructive/5 p-3">
                <p className="text-sm text-foreground">
                  {text("No se pudieron cargar las sucursales oficiales.", "Official branches could not be loaded.")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2 min-h-9"
                  data-testid={`service-branch-retry-${endpoint}`}
                  disabled={disabled || loading}
                  onClick={onRetry}
                >
                  {text("Reintentar", "Retry")}
                </Button>
              </div>
            ) : filteredBranches.length > 0 ? (
              filteredBranches.map(branch => (
                <button
                  key={branch.id}
                  type="button"
                  data-testid={`service-branch-option-${endpoint}-${branch.id}`}
                  disabled={disabled}
                  onClick={() => selectBranch(branch)}
                  className="w-full rounded-md border border-transparent px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  <span className="block text-sm font-semibold text-foreground">{branch.name}</span>
                  <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{branch.address}</span>
                  {branch.region && (
                    <span className="mt-1 block text-xs text-muted-foreground">{branch.region}</span>
                  )}
                </button>
              ))
            ) : (
              <p role="status" className="rounded-md bg-muted/50 px-3 py-3 text-sm text-muted-foreground">
                {branches.length
                  ? text("No hay sucursales que coincidan con la búsqueda.", "No branches match this search.")
                  : text("No hay sucursales oficiales disponibles.", "No official branches are available.")}
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
