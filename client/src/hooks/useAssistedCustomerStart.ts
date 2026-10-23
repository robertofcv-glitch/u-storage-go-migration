import { useEffect, useRef, useState } from "react";
import { assistedQuoteRequest, assistedStartMessage } from "@/lib/assistedQuoteRequest";

export type AssistedCustomer = {
  id: string; fullName?: string | null; name?: string | null; email?: string | null; phone?: string | null;
};
const keySlot = "ruku_assisted_start_key";
const validEmail = (value: string) => !value.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const validPhone = (value: string) => !value.trim() || /^\d{7,15}$/.test(value.replace(/\D/g, ""));
type SavedStart = { quoteId: string; quoteNumber: string | null; contactName: string | null; canResume: boolean };

export function useAssistedCustomerStart(es: boolean, onStarted: (draft: any) => void, clearSession: () => void,
  onRecovered: (quoteId: string) => void, recoveryEnabled = true) {
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [email, setEmail] = useState("");
  const [search, setSearch] = useState(""), [matches, setMatches] = useState<AssistedCustomer[]>([]);
  const [selected, setSelected] = useState<AssistedCustomer | null>(null);
  const [searched, setSearched] = useState(false), [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState(""), [error, setError] = useState("");
  const [continueAsNew, setContinueAsNew] = useState(false), [needsChoice, setNeedsChoice] = useState(false);
  const [starting, setStarting] = useState(false), [uncertain, setUncertain] = useState(false);
  const [checking, setChecking] = useState(recoveryEnabled), [savedStart, setSavedStart] = useState<SavedStart | null>(null);
  const [notice, setNotice] = useState("");
  const mounted = useRef(true), recoveryEpoch = useRef(0), recoveredKey = useRef<string | null>(null);
  const epoch = useRef(0), inFlight = useRef(false);
  const identityReady = name.trim().length >= 2 && !!(phone.trim() || email.trim()) && validEmail(email) && validPhone(phone);
  const invalidateSearch = () => {
    epoch.current++; setSearchBusy(false); setSearchError(""); setSearched(false);
  };
  const recover = async () => {
    const current = ++recoveryEpoch.current;
    setChecking(true); setError(""); setNotice("");
    try {
      const key = sessionStorage.getItem(keySlot);
      if (!key) return;
      const data = await assistedQuoteRequest(`/api/admin/assisted-quotes/starts/${encodeURIComponent(key)}`);
      if (!mounted.current || current !== recoveryEpoch.current) return;
      if (data.state === "saved" && typeof data.saved?.quoteId === "string") {
        recoveredKey.current = key; setSavedStart(data.saved); setUncertain(false);
      } else if (data.state === "not_found") {
        // Keep this key: an older request might not have acquired its lock yet.
        // A subsequent start still uses it, so only one attempt can commit.
        setSavedStart(null); setUncertain(false);
        setNotice(es ? "No encontramos un inicio guardado. Puedes continuar; reutilizaremos la misma clave para evitar duplicados."
          : "No saved start was found. You can continue; the same retry key will be reused to prevent duplicates.");
      } else throw new Error("Unconfirmed recovery");
    } catch (caught) {
      if (!mounted.current || current !== recoveryEpoch.current) return;
      setUncertain(true);
      setError(assistedStartMessage({ ...(caught as any), code: "ASSISTED_START_RECOVERY_UNAVAILABLE" }, es));
    } finally {
      if (mounted.current && current === recoveryEpoch.current) setChecking(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    if (recoveryEnabled) void recover();
    else setChecking(false);
    return () => { mounted.current = false; epoch.current++; recoveryEpoch.current++; };
  }, [recoveryEnabled]);
  const retireSavedStart = () => {
    if (!savedStart || checking || inFlight.current) return false;
    try {
      clearSession();
      if (sessionStorage.getItem(keySlot) === recoveredKey.current) sessionStorage.removeItem(keySlot);
    } catch {
      setError(assistedStartMessage({ code: "ASSISTED_BROWSER_STORAGE_REQUIRED" }, es)); return false;
    }
    recoveryEpoch.current++; recoveredKey.current = null;
    setSavedStart(null); setUncertain(false); setError(""); setNotice("");
    return true;
  };
  const openSaved = () => {
    const quoteId = savedStart?.quoteId;
    if (quoteId && savedStart?.canResume && retireSavedStart()) onRecovered(quoteId);
  };
  const acknowledgeAndStartAnother = () => {
    if (!retireSavedStart()) return;
    invalidateSearch(); setSelected(null); setContinueAsNew(false); setNeedsChoice(false);
    setName(""); setEmail(""); setPhone(""); setSearch(""); setMatches([]);
  };
  const changeSearch = (value: string) => {
    invalidateSearch(); setSearch(value); setMatches([]); setNeedsChoice(false);
  };
  const edit = (field: "name" | "phone" | "email", value: string) => {
    if (starting || uncertain || checking || savedStart) return;
    invalidateSearch(); setMatches([]); setNeedsChoice(false); setContinueAsNew(false); setError("");
    ({ name: setName, phone: setPhone, email: setEmail }[field])(value);
  };
  const select = (customer: AssistedCustomer) => {
    if (starting || uncertain || checking || savedStart) return;
    invalidateSearch(); clearSession(); setSelected(customer); setContinueAsNew(false); setNeedsChoice(false); setError("");
    setName(customer.fullName || customer.name || ""); setPhone(customer.phone || ""); setEmail(customer.email || "");
  };
  const clearSelection = () => {
    if (starting || uncertain || checking || savedStart) return;
    invalidateSearch(); clearSession(); setSelected(null); setContinueAsNew(false); setNeedsChoice(false);
    setName(""); setEmail(""); setPhone(""); setSearch(""); setMatches([]); setError("");
  };
  const searchCustomers = async () => {
    if (search.trim().length < 3 || inFlight.current || uncertain || checking || savedStart) return;
    const current = ++epoch.current;
    setSearchBusy(true); setSearchError(""); setSearched(false); setMatches([]); setNeedsChoice(false);
    try {
      const data = await assistedQuoteRequest(`/api/admin/assisted-quotes/customers?q=${encodeURIComponent(search.trim())}`);
      if (current !== epoch.current) return;
      setMatches(data.customers || []); setSearched(true);
    } catch {
      if (current === epoch.current) setSearchError(es
        ? "No pudimos buscar clientes. Intenta de nuevo o ingresa un prospecto; al guardar verificaremos coincidencias."
        : "Client search is unavailable. Retry or enter a lead; matching clients will be checked when saving.");
    } finally { if (current === epoch.current) setSearchBusy(false); }
  };
  const begin = async () => {
    if (inFlight.current || !identityReady || uncertain || checking || savedStart) return;
    inFlight.current = true; setStarting(true); setError(""); invalidateSearch();
    // Retain only an opaque retry key across reloads; never customer information.
    // The server binds it to this operator and the original submitted content.
    try {
      let startKey: string;
      try {
        startKey = sessionStorage.getItem(keySlot) || crypto.randomUUID();
        sessionStorage.setItem(keySlot, startKey);
      } catch { throw { code: "ASSISTED_BROWSER_STORAGE_REQUIRED", outcome: "not_saved", status: 400 }; }
      const payload = {
        startKey, customerId: selected?.id, customerName: name.trim(),
        customerPhone: phone.trim() || undefined, customerEmail: email.trim() || undefined,
        confirmNewLead: continueAsNew,
      };
      const data = await assistedQuoteRequest("/api/admin/assisted-quotes/drafts", {
        method: "POST", body: JSON.stringify(payload),
      });
      if (!mounted.current) return;
      if (!data.quote?.id) throw new Error("Unconfirmed assisted start");
      clearSession();
      if (sessionStorage.getItem(keySlot) === payload.startKey) sessionStorage.removeItem(keySlot);
      setUncertain(false); onStarted(data.quote);
    } catch (caught: any) {
      if (!mounted.current) return;
      if (caught.code === "ASSISTED_CUSTOMER_MATCH" && Array.isArray(caught.customers)) {
        setMatches(caught.customers); setNeedsChoice(true); setSearched(true); setUncertain(false);
      } else if (caught.code === "ASSISTED_START_ALREADY_SAVED") {
        await recover();
      } else {
        setUncertain(caught.outcome !== "not_saved" && !(caught.status >= 400 && caught.status < 500));
        setError(assistedStartMessage(caught, es));
      }
    } finally { inFlight.current = false; if (mounted.current) setStarting(false); }
  };
  return {
    name, phone, email, setName, setPhone, setEmail, search, changeSearch, matches, selected, setSelected,
    searched, searchBusy, searchError, searchCustomers, continueAsNew,
    confirmNewLead: () => { setContinueAsNew(true); setNeedsChoice(false); },
    needsChoice, select, clearSelection, edit, identityReady, starting, uncertain, error, begin,
    checking, savedStart, notice, recover, openSaved, acknowledgeAndStartAnother,
    identityLocked: starting || uncertain || checking || !!savedStart,
  };
}
