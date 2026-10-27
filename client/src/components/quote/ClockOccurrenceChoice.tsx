import { PlatformSelect } from "@/components/ui/platform-select";
import type { Disambiguation } from "@shared/cityTime";

/** Only applies when the entered local clock has two valid instants. */
export function ClockOccurrenceChoice({ value, onChange, es }: {
  value: Disambiguation | undefined; onChange: (value: Disambiguation | undefined) => void; es: boolean;
}) {
  return <label className="block text-xs text-muted-foreground">
    {es ? "Horas repetidas por cambio de horario" : "Clock times repeated at a seasonal transition"}
    <PlatformSelect className="ml-2 rounded border bg-background p-2" value={value || ""} onChange={event => onChange((event.target.value || undefined) as Disambiguation | undefined)}>
      <option value="">{es ? "Solicitar elección" : "Require an explicit choice"}</option>
      <option value="earlier">{es ? "Primera ocurrencia" : "Earlier occurrence"}</option>
      <option value="later">{es ? "Segunda ocurrencia" : "Later occurrence"}</option>
    </PlatformSelect>
  </label>;
}
