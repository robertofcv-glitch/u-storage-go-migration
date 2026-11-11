import { useEffect, useRef, useState, type SetStateAction } from "react";

// In-memory only: uncertain responses survive company/form retirement, but
// never become an editable draft or a command for another membership.
const responses = new Map<string, unknown>();
export function usePartnerResponseJournal<T>(scope: string, empty: T) {
  const [value, update] = useState<T>(() => responses.has(scope) ? responses.get(scope) as T : empty);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const set = (next: SetStateAction<T>) => {
    const previous = responses.has(scope) ? responses.get(scope) as T : empty;
    const result = typeof next === "function" ? (next as (old: T) => T)(previous) : next;
    if (result == null || typeof result === "object" && !Object.keys(result).length) responses.delete(scope);
    else responses.set(scope, result);
    if (mounted.current) update(result);
  };
  return [value, set] as const;
}
