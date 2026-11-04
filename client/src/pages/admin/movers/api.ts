import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentIdentity } from "@/hooks/useAuth";
import type { MoverFinanceFilters, MoverFinanceView } from "@shared/moverFinance";
import type { MoverQualityView, QualityEvent, QualityIncident } from "@shared/moverQuality";
import { incidentInput, incidentUpdate } from "@shared/moverQuality";
import type { z } from "zod";
import type { CommitmentsResponse, DetailResponse, DirectoryResponse, ProfileResponse, Readiness } from "./types";

export function useMoverScope() {
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  return JSON.stringify([identity.sessionId, identity.data?.user?.id, identity.data?.isImpersonated,
    access?.activePlatformRole, [...(access?.effectivePermissions || [])].sort()]);
}

function useScopedResource<T>(url: string, scope: string, enabled = true) {
  const client = useQueryClient();
  const queryKey = [url, scope] as const;
  const query = useQuery<T>({
    queryKey, enabled, retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<T>;
    },
  });
  useEffect(() => () => {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }, [client, scope, url]);
  return query;
}

export const useMoverDirectory = (scope: string) =>
  useScopedResource<DirectoryResponse>("/api/admin/operations/partners", scope);
export const useMoverDetail = (id: string, scope: string) =>
  useScopedResource<DetailResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}`, scope, !!id);
export const useMoverProfile = (id: string, scope: string, enabled: boolean) =>
  useScopedResource<ProfileResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}/profile`, scope, !!id && enabled);
export const useMoverReadiness = (id: string, scope: string, enabled = true) =>
  useScopedResource<Readiness>(`/api/admin/operations/partners/${encodeURIComponent(id)}/readiness`, scope, !!id && enabled);
export const useMoverCommitments = (id: string, scope: string, enabled: boolean) =>
  useScopedResource<CommitmentsResponse>(`/api/admin/operations/partners/${encodeURIComponent(id)}/commitments`, scope, !!id && enabled);

export function useMoverFinance(id: string, scope: string, filters: MoverFinanceFilters, enabled: boolean) {
  const client = useQueryClient();
  const params = new URLSearchParams();
  for (const key of ["from", "to", "currency", "stage", "exception"] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  const query = params.toString();
  const url = `/api/admin/operations/partners/${encodeURIComponent(id)}/finance${query ? `?${query}` : ""}`;
  const queryKey = [url, scope] as const;
  const result = useQuery<MoverFinanceView>({
    queryKey,
    enabled: !!id && enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal, credentials: "include" });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<MoverFinanceView>;
    },
  });
  useEffect(() => () => {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }, [client, scope, url]);
  return result;
}

export function useMoverQuality(id: string, scope: string, enabled = true) {
  const url = `/api/admin/operations/partners/${encodeURIComponent(id)}/quality`;
  return useScopedResource<MoverQualityView>(url, scope, !!id && enabled);
}

export type MoverActivityView = { companyId: string; activity: QualityEvent[]; sources: MoverQualityView["sources"] };

export function useMoverActivity(id: string, scope: string, enabled = true) {
  const url = `/api/admin/operations/partners/${encodeURIComponent(id)}/activity`;
  return useScopedResource<MoverActivityView>(url, scope, !!id && enabled);
}

export async function createMoverIncident(id: string, input: z.infer<typeof incidentInput>) {
  return requestJson<QualityIncident>(`/api/admin/operations/partners/${encodeURIComponent(id)}/incidents`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
}

export async function updateMoverIncident(id: string, incidentId: string, input: z.infer<typeof incidentUpdate>) {
  return requestJson<QualityIncident>(`/api/admin/operations/partners/${encodeURIComponent(id)}/incidents/${encodeURIComponent(incidentId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new MoverRequestError(response.status, typeof body?.code === "string" ? body.code : undefined);
  }
  return response.json() as Promise<T>;
}

export class MoverRequestError extends Error {
  constructor(public status: number, public code?: string) {
    // Do not render arbitrary upstream HTML, database errors or user payloads.
    // Preserve the established numeric-message contract for other workspace
    // editors, while activation consumes structured status/code explicitly.
    super(String(status));
  }
}

export function activationError(error: unknown, es: boolean) {
  const status = error instanceof MoverRequestError ? error.status : 0;
  const code = error instanceof MoverRequestError ? error.code : undefined;
  if (code === "EMAIL_VERIFICATION_REQUIRED") return es
    ? "Verifica el correo de tu cuenta antes de continuar." : "Verify your account email before continuing.";
  if (code === "ADMIN_ACCOUNT_INACTIVE") return es
    ? "La cuenta administrativa no está activa. Solicita una revisión de acceso." : "The administrator account is inactive. Ask for an access review.";
  if (code?.startsWith("IDENTITY_UNAVAILABLE") || code === "ACCOUNT_SCHEMA_NOT_READY") return es
    ? "No se pudo verificar la identidad. Solicita una revisión del acceso antes de cambiar la activación."
    : "Identity could not be verified. Ask for an access review before changing activation.";
  if (code === "CSRF_ORIGIN_REJECTED") return es
    ? "Abre el sitio publicado directamente y realiza la acción desde ese mismo sitio."
    : "Open the published site directly and perform the action from that same site.";
  if (code === "ACTIVATION_IMPERSONATION_DENIED") return es
    ? "Utiliza tu propia sesión de administrador, sin suplantación." : "Use your own administrator session without impersonation.";
  if (code === "COMPANY_RELATIONSHIP_REQUIRED") return es
    ? "La relación de empresa debe estar activa y clasificada como partner. Solicita su revisión; la activación no modifica esa relación."
    : "The company relationship must be active and classified as a partner. Ask for a relationship review; activation does not change it.";
  if (status === 401) return es ? "Inicia sesión de nuevo para continuar." : "Sign in again to continue.";
  if (status === 404) return es
    ? "La empresa ya no está disponible. Vuelve al directorio de Movers y verifica la empresa existente."
    : "The company is no longer available. Return to the Mover directory and verify the existing company.";
  if (status === 403) return es
    ? "Tu rol actual no permite esta acción. Selecciona un rol asignado con acceso a Movers o solicita acceso a un administrador. No se guardaron cambios."
    : "Your current role cannot perform this action. Select an assigned role with Mover access or ask an administrator for access. No changes were saved.";
  if (status === 409) return es
    ? "El estado o la relación de empresa cambió. Vuelve a consultar la activación y revisa el estado antes de guardar."
    : "The company state or relationship changed. Reload activation and review its state before saving.";
  if (status === 503 || code === "ACTIVATION_SETUP_REQUIRED") return es
    ? "La configuración técnica de activación no está disponible. Solicita su revisión; no es necesario volver a guardar el perfil."
    : "Technical activation setup is unavailable. Ask for a setup review; resaving the profile is not required.";
  if (status === 400) return es ? "La solicitud no es válida. Vuelve a abrir el panel de la empresa." : "The request is invalid. Reopen the company panel.";
  return es ? "No se pudo confirmar el guardado. Consulta el estado antes de intentar otro cambio."
    : "The save could not be confirmed. Check the current state before attempting another change.";
}
