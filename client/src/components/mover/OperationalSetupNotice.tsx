import { Link } from "wouter";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { OperationalSetup } from "@/hooks/useOperationalSetup";

export function OperationalSetupNotice({ access, destination }: { access: OperationalSetup; destination: "fleet" | "drivers" | "calendar" | "jobs" }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  if (access.staffView) return null;
  return <section role="status" className="min-w-0 space-y-3 rounded-xl border bg-amber-50 p-4 text-sm [overflow-wrap:anywhere]">
    <h2 className="font-semibold">{es ? "Acceso a herramientas operativas" : "Operational tool access"}</h2>
    {access.loading ? <p>{es ? "Verificando requisitos de la empresa…" : "Checking company requirements…"}</p> : access.unavailable ? <p>{access.denied
      ? (es ? "Acceso denegado. Se requiere una membresía activa autorizada; una empresa suspendida o inactiva no puede usar estas herramientas. Guardar el perfil no restaura este acceso." : "Access denied. An authorized active membership is required; suspended or inactive companies cannot use these tools. Saving the profile does not restore this access.")
      : (es ? "No se pudo verificar el acceso a esta empresa. Reintenta; un fallo técnico no es un requisito de perfil." : "Access to this company could not be verified. Retry; a technical failure is not a profile requirement.")}</p> : <>
      <p>{access.canRead
        ? (es ? "Puedes consultar la información básica disponible. Cada acción requiere sus propios permisos y requisitos técnicos." : "You can view the available basic information. Each action still requires its own permissions and technical prerequisites.")
        : (es ? "La consulta operativa requiere acceso de empresa y aprobación vigente." : "Operational viewing requires company access and current approval.")}</p>
      {!access.approved && <p>{es ? "La empresa necesita aprobación activa de la plataforma. Guardar el perfil no aprueba ni reactiva la empresa." : "The company needs active platform approval. Saving the profile does not approve or reactivate the company."}</p>}
      {access.administrativeOverride && <p>{es ? "Herramientas habilitadas por administración. Los requisitos de perfil y aprobación están exceptuados; los permisos y controles técnicos siguen vigentes." : "Tools enabled by administration. Profile and approval prerequisites are bypassed; permissions and technical checks still apply."}</p>}
      {access.setup && !access.setup.complete && !access.administrativeOverride && <div className="space-y-2">
        <p>{es ? "Los cambios de flota, personal, disponibilidad y despacho requieren completar el perfil, además de aprobación y permisos." : "Fleet, personnel, availability and dispatch changes require profile completion as well as approval and permissions."}</p>
        <p>{access.setup.needsReconciliation
          ? (es ? "El perfil cumple los requisitos, pero falta confirmar su finalización. Si se autorizó la activación administrativa, solicita a Operaciones que confirme la excepción guardada; esa excepción no requiere volver a guardar el perfil." : "The profile meets the requirements, but completion has not been confirmed. If administrative activation was authorized, ask Operations to confirm the saved exception; that exception does not require resaving the profile.")
          : (es ? "Faltan estos requisitos del perfil de empresa:" : "These company profile requirements are missing:")}</p>
        <ul className="list-inside list-disc">{access.setup.unmetRequirements.map(item => <li key={item.field}>{es ? item.es : item.en}</li>)}</ul>
        {access.canComplete ? <Link className="inline-flex font-semibold underline" href={`/mover/dashboard/profile?partnerCompany=${encodeURIComponent(access.companyId)}&completeSetup=${destination}`}>{es ? "Completar perfil de empresa" : "Complete company profile"}</Link>
          : <p>{es ? "Solicita a un propietario o administrador con permiso de editar el perfil que complete la configuración." : "Ask an owner or administrator with profile editing permission to complete setup."}</p>}
      </div>}
      <ul className="list-inside list-disc">
        {!access.hasRole("fleet:manage") && <li>{es ? "Tu rol no permite administrar flota ni personal." : "Your role cannot manage fleet or personnel."}</li>}
        {!access.hasRole("availability:manage") && <li>{es ? "Tu rol no permite modificar disponibilidad." : "Your role cannot change availability."}</li>}
        {!access.hasRole("dispatch:manage") && <li>{es ? "Tu rol no permite administrar despacho." : "Your role cannot manage dispatch."}</li>}
      </ul>
    </>}
    <Button variant="outline" disabled={access.loading} onClick={() => void access.retry()}>{es ? "Actualizar requisitos" : "Refresh requirements"}</Button>
  </section>;
}

/** A failed resource query is never evidence that the company needs onboarding. */
export function OperationalResourceError({ error, retry }: { error: unknown; retry: () => void }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const denied = [401, 403].includes(Number((error as { status?: number })?.status));
  const reference = (error as { supportReference?: string })?.supportReference;
  return <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm">
    <p>{denied
      ? (es ? "No tienes acceso a este recurso. Actualiza los requisitos y revisa tus permisos." : "You do not have access to this resource. Refresh requirements and check your permissions.")
      : (es ? "Este recurso no está disponible por un problema técnico o de configuración de base de datos. Guardar el perfil no lo corrige; solicita ayuda al equipo técnico si persiste." : "This resource is unavailable due to a technical or database setup problem. Saving the profile does not fix it; ask the technical team for help if it persists.")}</p>
    <Button variant="outline" onClick={retry}>{es ? "Reintentar" : "Retry"}</Button>
    {reference && /^[0-9a-f-]{36}$/i.test(reference) && <p>{es ? "Referencia de soporte" : "Support reference"}: {reference}</p>}
  </div>;
}
