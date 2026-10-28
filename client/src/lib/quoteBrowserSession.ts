// Quote session continuity must work in-memory when browser storage is denied.
// This is not durable across reloads; it never grants access to private quote data.
const memory = new Map<string, string>();
export const quoteBrowserSession = {
  keys(): string[] {
    try { return Object.keys(globalThis.sessionStorage); }
    catch { return [...memory.keys()]; }
  },
  getItem(key: string): string | null {
    try {
      const value = globalThis.sessionStorage.getItem(key);
      if (value === null) memory.delete(key);
      else memory.set(key, value);
      return value;
    }
    catch { return memory.get(key) ?? null; }
  },
  setItem(key: string, value: string) {
    memory.set(key, value);
    try { globalThis.sessionStorage.setItem(key, value); } catch { /* Memory only. */ }
  },
  removeItem(key: string) {
    memory.delete(key);
    try { globalThis.sessionStorage.removeItem(key); } catch { /* Memory only. */ }
  },
};
