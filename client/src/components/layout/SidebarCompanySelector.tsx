import { Building2, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface SidebarCompanySelectorOption {
  id: string;
  name: string;
  detail?: string;
}

export interface SidebarCompanySelectorProps {
  expanded: boolean;
  label: string;
  selected: string;
  options: SidebarCompanySelectorOption[];
  onSelect: (id: string) => void;
  disabled?: boolean;
  unavailableLabel: string;
  testId?: string;
}

export function SidebarCompanySelector({
  expanded,
  label,
  selected,
  options,
  onSelect,
  disabled = false,
  unavailableLabel,
  testId,
}: SidebarCompanySelectorProps) {
  if (options.length === 0) return null;

  const selectedOption = options.find((option) => option.id === selected);
  const selectedName = selectedOption?.name ?? unavailableLabel;
  const canSwitch = options.length > 1 && !disabled;

  return (
    <div className="border-b border-slate-200 px-3 pb-3">
      {expanded ? (
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
          {label}
        </p>
      ) : (
        <span className="sr-only">{label}</span>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant={expanded ? "outline" : "ghost"}
            size={expanded ? "default" : "icon"}
            className={
              expanded
                ? "h-auto min-h-10 w-full justify-between gap-2 px-3 py-2 text-left"
                : "mx-auto flex h-10 w-10 text-muted-foreground hover:bg-accent hover:text-foreground"
            }
            aria-label={`${label}: ${selectedName}`}
            data-selected={selected}
            aria-haspopup="menu"
            disabled={!canSwitch}
            data-testid={testId}
          >
            <span className={expanded ? "flex min-w-0 flex-1 items-start gap-2" : "flex items-center justify-center"}>
              <Building2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {expanded && (
                <span className="min-w-0 whitespace-normal break-words leading-snug">
                  {selectedName}
                </span>
              )}
            </span>
            {expanded && canSwitch && (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          sideOffset={4}
            className="max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] w-[min(18rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain"
        >
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            {label}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={selected} onValueChange={onSelect}>
            {options.map((option) => (
              <DropdownMenuRadioItem
                key={option.id}
                data-company-id={option.id}
                value={option.id}
                disabled={disabled}
                className="items-start py-2"
              >
                <span className="flex min-w-0 flex-col whitespace-normal break-words leading-snug">
                  <span className="break-words">{option.name}</span>
                  {option.detail && (
                    <span className="mt-0.5 text-xs font-normal text-muted-foreground">
                      {option.detail}
                    </span>
                  )}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
