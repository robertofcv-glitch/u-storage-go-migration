import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { partnerLanding } from "@shared/partnerAccess";

export default function AcceptCompanyInvitation() {
  const { token } = useParams<{ token: string }>();
  const { user, isLoading, identityQueryKey } = useAuth();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [acceptedDestination, setAcceptedDestination] = useState("/mover/dashboard");
  const beginInvitationAuth = (path: "/sign-in" | "/sign-up") => {
    try {
      window.sessionStorage.setItem("launch_return_to", `${window.location.pathname}${window.location.search}${window.location.hash}`);
    } catch { /* The invitation link remains usable if session storage is unavailable. */ }
    setLocation(path);
  };

  const accept = async () => {
    setAccepting(true);
    setError("");
    try {
      const response = await fetch(`/api/partner/company/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        credentials: "include",
      });
      const body = await response.json().catch(() => ({})) as { message?: string; role?: string; membership?: { role?: string; companyId?: string } };
      if (!response.ok) throw new Error(body.message || (es ? "No se pudo aceptar la invitación" : "Could not accept invitation"));
      const filters = { predicate: (query: { queryKey: readonly unknown[] }) => {
        const key = query.queryKey[0];
        return typeof key === "string" && (key.startsWith("partner-") || key.startsWith("mover-"));
      } };
      await queryClient.cancelQueries(filters);
      queryClient.removeQueries(filters);
      await queryClient.invalidateQueries({ queryKey: identityQueryKey });
      const destination = partnerLanding(body.membership?.role || body.role || "admin") +
        (body.membership?.companyId ? `?partnerCompany=${encodeURIComponent(body.membership.companyId)}` : "");
      setAcceptedDestination(destination);
      setAccepted(true);
      window.setTimeout(() => setLocation(destination), 900);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (es ? "No se pudo aceptar la invitación" : "Could not accept invitation"));
    } finally {
      setAccepting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--usg-paper)] px-4">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <Building2 className="mx-auto h-10 w-10 text-[var(--usg-purple)]" />
          <CardTitle>{es ? "Invitación a empresa" : "Company invitation"}</CardTitle>
          <CardDescription>
            {es ? "Únete con tu propia cuenta para colaborar con el equipo." : "Join with your own account to collaborate with the team."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          {isLoading ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : accepted ? (
            <>
              <CheckCircle2 className="mx-auto h-10 w-10 text-green-600" />
              <p>{es ? "La invitación fue aceptada." : "The invitation was accepted."}</p>
              <Button asChild><Link href={acceptedDestination}>{es ? (acceptedDestination.endsWith("my-jobs") ? "Abrir mis trabajos" : "Abrir espacio de empresa") : (acceptedDestination.endsWith("my-jobs") ? "Open my jobs" : "Open company workspace")}</Link></Button>
            </>
          ) : !user ? (
            <>
              <p className="text-sm text-muted-foreground">{es ? "Crea tu cuenta con el correo que recibió la invitación y elige tu propia contraseña. Después volverás aquí para aceptar. Si ya tienes una cuenta, inicia sesión." : "Create your account with the email that received the invitation and choose your own password. Then return here to accept. If you already have an account, sign in."}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => beginInvitationAuth("/sign-up")}>{es ? "Crear cuenta" : "Create account"}</Button>
                <Button variant="outline" onClick={() => beginInvitationAuth("/sign-in")}>{es ? "Ya tengo cuenta · Iniciar sesión" : "Already have an account · Sign in"}</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm">{user.email}</p>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button onClick={accept} disabled={accepting}>
                {accepting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {es ? "Aceptar invitación" : "Accept invitation"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}