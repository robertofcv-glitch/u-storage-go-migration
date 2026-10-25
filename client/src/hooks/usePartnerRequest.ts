import { useCallback } from "react";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { dispatchRequest as request } from "@/components/mover/dispatchApi";

/** Bind at render time: an old editor can never write using a new selection. */
export function usePartnerRequest() {
  const context = usePartnerCompany();
  const companyId = context?.active?.company.id;
  return useCallback(<T,>(path: string, init?: RequestInit) => {
    if (!/^\/api\/(?:partner|mover)\//.test(path)) return request<T>(path, init);
    if (!companyId) return Promise.reject(new Error("Select an authorized Mover company first"));
    return request<T>(path, { ...init, headers: { ...init?.headers, "X-Partner-Company": companyId } });
  }, [companyId]);
}

export function usePartnerFetch() {
  const context = usePartnerCompany();
  const companyId = context?.active?.company.id;
  return useCallback((path: RequestInfo | URL, init?: RequestInit) => {
    if (!/^\/api\/(?:partner|mover)\//.test(String(path))) return window.fetch(path, init);
    if (!companyId) return Promise.reject(new Error("Select an authorized Mover company first"));
    const headers = new Headers(init?.headers);
    headers.set("X-Partner-Company", companyId);
    return window.fetch(path, { ...init, headers, credentials: "include" });
  }, [companyId]);
}
