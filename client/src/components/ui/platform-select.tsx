import * as React from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./command";
import { cn } from "@/lib/utils";

type Option = { value: string; label: React.ReactNode; text: string; disabled: boolean };
type Props = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "multiple" | "size"> & {
  searchable?: boolean;
};
const textOf = (node: React.ReactNode): string => React.Children.toArray(node).map(child =>
  React.isValidElement<{ children?: React.ReactNode }>(child) ? textOf(child.props.children) : String(child ?? "")
).join("");

function optionsOf(children: React.ReactNode, disabled = false): Option[] {
  return React.Children.toArray(children).flatMap(child => {
    if (!React.isValidElement<React.OptionHTMLAttributes<HTMLOptionElement>>(child)) return [];
    if (child.type === "option") return [{
      value: String(child.props.value ?? textOf(child.props.children)),
      label: child.props.children,
      text: child.props.label ?? textOf(child.props.children),
      disabled: disabled || !!child.props.disabled,
    }];
    return optionsOf(child.props.children, disabled || !!child.props.disabled);
  });
}

/**
 * Migration boundary for single-value HTML option declarations. The only native
 * select is a noninteractive form/constraint-validation bridge; users always
 * interact with Radix Select or the shared searchable Command/Popover.
 */
export function PlatformSelect({
  children, value, defaultValue, onChange, onInvalid, onBlur, onFocus,
  id, name, form, required, disabled, className, style, searchable,
  "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy, "aria-invalid": ariaInvalid,
  ...props
}: Props) {
  const { i18n } = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language || "es").startsWith("es");
  const generatedId = React.useId();
  const triggerId = id || generatedId;
  const nativeRef = React.useRef<HTMLSelectElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const [uncontrolledValue, setUncontrolledValue] = React.useState(String(defaultValue ?? ""));
  const [open, setOpen] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const [implicitLabel, setImplicitLabel] = React.useState<string>();
  const options = optionsOf(children);
  // Native selects display the first enabled option when the value is absent.
  // Do not emit a change while resolving display or retiring scoped options.
  const current = String(value ?? uncontrolledValue);
  const selected = options.find(option => option.value === current) || options.find(option => !option.disabled);
  const displayedValue = selected?.value ?? "";
  const useSearch = searchable ?? options.length > 12;
  const encode = (v: string) => `option:${v}`;
  React.useLayoutEffect(() => {
    if (ariaLabel || ariaLabelledBy) return;
    const trigger = triggerRef.current;
    const label = trigger?.closest("label") || trigger?.previousElementSibling;
    if (label?.tagName.toLowerCase() !== "label") return;
    // For a wrapping label use only its caption, never the selected value.
    const clone = label.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("button,select,[data-platform-select-bridge],[role=alert]").forEach(node => node.remove());
    setImplicitLabel(clone.textContent?.trim() || undefined);
  }, [ariaLabel, ariaLabelledBy, children]);
  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  React.useEffect(() => {
    const element = nativeRef.current;
    const reset = () => {
      if (value === undefined) setUncontrolledValue(String(defaultValue ?? options[0]?.value ?? ""));
      setInvalid(false);
      setOpen(false);
    };
    element?.form?.addEventListener("reset", reset);
    return () => element?.form?.removeEventListener("reset", reset);
  }, [value, defaultValue, children]);
  const choose = (next: string) => {
    const element = nativeRef.current;
    if (!element || disabled || !options.some(option => option.value === next && !option.disabled)) return;
    if (next === displayedValue) { setOpen(false); return; }
    element.value = next;
    // A genuine bubbling change preserves ancestor dirty-form tracking as well
    // as the select target expected by conversions and confirmation handlers.
    // Opening, focusing and scope retirement never dispatch this event.
    element.dispatchEvent(new Event("change", { bubbles: true }));
    // A declined confirmation or an action selector may intentionally keep its
    // controlled value unchanged.
    if (value !== undefined) element.value = String(value);
    setOpen(false);
  };
  const triggerProps = {
    id: triggerId,
    ref: triggerRef,
    disabled,
    "aria-label": ariaLabel || implicitLabel,
    "aria-labelledby": ariaLabelledBy,
    "aria-describedby": [ariaDescribedBy, invalid && !disabled ? `${generatedId}-error` : ""].filter(Boolean).join(" ") || undefined,
    "aria-required": required,
    "aria-invalid": ariaInvalid || invalid || undefined,
    "data-platform-select": "",
    "data-value": displayedValue,
    "data-testid": props["data-testid" as keyof typeof props],
    className: cn("min-h-10 min-w-0 w-auto max-w-full gap-2 text-left font-normal aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-destructive", className, "flex items-center justify-between"),
    style,
    onBlur: () => {
      if (nativeRef.current) onBlur?.({ target: nativeRef.current, currentTarget: nativeRef.current } as React.FocusEvent<HTMLSelectElement>);
    },
    onFocus: () => {
      if (nativeRef.current) onFocus?.({ target: nativeRef.current, currentTarget: nativeRef.current } as React.FocusEvent<HTMLSelectElement>);
    },
  };
  return <>
    {useSearch ? <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" role="combobox" aria-expanded={open} {...triggerProps}
          className={cn("flex w-full items-center justify-between rounded-lg border border-input bg-card px-3 py-2 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50", triggerProps.className)}>
          <span className="min-w-0 flex-1 truncate">{selected?.label || (es ? "Seleccionar" : "Select")}</span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-0 overflow-hidden p-0">
        <Command filter={(v, query) => v.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) ? 1 : 0}>
          <CommandInput aria-label={es ? "Buscar opciones" : "Search options"} placeholder={es ? "Buscar…" : "Search…"} />
          <CommandList>
            <CommandEmpty>{es ? "Sin resultados" : "No results"}</CommandEmpty>
            <CommandGroup>{options.map(option => <CommandItem key={option.value}
              value={`${option.text} ${encode(option.value)}`} disabled={option.disabled}
              data-platform-value={option.value} aria-selected={displayedValue === option.value}
              onSelect={() => choose(option.value)} className="min-h-9 whitespace-normal [overflow-wrap:anywhere]">
              <span className="min-w-0 flex-1">{option.label}</span>
              {displayedValue === option.value && <Check aria-hidden className="h-4 w-4 shrink-0" />}
            </CommandItem>)}</CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover> : <Select value={encode(displayedValue)} disabled={disabled} open={open} onOpenChange={setOpen}
      onValueChange={next => choose(next.slice("option:".length))}>
      <SelectTrigger {...triggerProps}><SelectValue placeholder={es ? "Seleccionar" : "Select"} /></SelectTrigger>
      <SelectContent>{options.map(option => <SelectItem key={option.value} value={encode(option.value)}
        data-platform-value={option.value} disabled={option.disabled}>{option.label}</SelectItem>)}</SelectContent>
    </Select>}
    <select data-platform-select-bridge="" aria-hidden="true" tabIndex={-1}
      ref={nativeRef} name={name} form={form} required={required} disabled={disabled}
      value={displayedValue} onChange={event => {
        setInvalid(false);
        onChange?.(event);
        // Some action-only native contracts deliberately clear the target
        // after handling it, so the same action can be chosen again.
        setUncontrolledValue(event.target.value);
      }}
      // Not display:none: required validation must be able to focus the trigger.
      className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
      onInvalid={event => {
        event.preventDefault();
        setInvalid(true);
        triggerRef.current?.focus();
        onInvalid?.(event);
      }}>
      {children}
    </select>
    {invalid && !disabled && <span id={`${generatedId}-error`} role="alert" className="mt-1 block text-sm text-destructive">
      {es ? "Selecciona una opción." : "Please select an option."}
    </span>}
  </>;
}
