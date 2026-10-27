import { useState } from "react";
import { PlatformSelect } from "@/components/ui/platform-select";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { apiRequest } from "@/lib/queryClient";
import { adminSidebarLinks } from "@/lib/adminSidebar";
import { canSeeAdminLink } from "@shared/adminPageAccess";
import { platformRoleLabel } from "@shared/platformAdmin";
import { Button } from "@/components/ui/button";

/** Explicit recovery, not an automatic fallback to another assigned privilege. */
export function AdminRoleRecovery({ roles }: { roles: { slug: string; name: string }[] }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const identity = useCurrentIdentity();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [selected, setSelected] = useState("");
  const change = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/admin/active-platform-role", { role: selected })).json(),
    onSuccess: async (data: { effectivePermissions: string[] }) => {
      await queryClient.invalidateQueries({ queryKey: identity.queryKey });
      const destination = adminSidebarLinks.find(link => canSeeAdminLink(link, data.effectivePermissions));
      if (destination) setLocation(destination.href);
    },
  });
  return <div role="alert" className="mx-auto max-w-lg space-y-4 p-8">
    <h1 className="text-xl font-semibold">{es ? "Selecciona un rol autorizado" : "Select an assigned role"}</h1>
    <p>{es ? "Tu selección anterior ya no está disponible. No se ha activado otro rol automáticamente."
      : "Your previous selection is no longer available. No other role has been activated automatically."}</p>
    <label className="block" htmlFor="recover-platform-role">{es ? "Rol de plataforma" : "Platform role"}</label>
    <PlatformSelect id="recover-platform-role" className="h-10 w-full rounded-md border bg-background px-3"
      value={selected} disabled={change.isPending} onChange={event => setSelected(event.target.value)}>
      <option value="">{es ? "Selecciona un rol" : "Choose a role"}</option>
      {roles.map(role => <option key={role.slug} value={role.slug}>{platformRoleLabel(role, i18n.language)}</option>)}
    </PlatformSelect>
    {change.isError && <p>{es ? "No se pudo verificar el acceso. Actualiza la página e inténtalo de nuevo."
      : "Access could not be verified. Refresh the page and try again."}</p>}
    <Button disabled={!selected || change.isPending} onClick={() => change.mutate()}>
      {es ? "Continuar" : "Continue"}
    </Button>
  </div>;
}
