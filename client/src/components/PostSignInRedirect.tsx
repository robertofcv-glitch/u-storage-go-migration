import { useEffect } from "react";
import { Redirect } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { postSignInPath, roleDashboard } from "@/lib/authRedirect";
import { isStaffEmail, type StaffApplicationStatus } from "@shared/staffAccess";

export function PostSignInRedirect() {
  const auth = useAuth();
  const user = auth.user;
  const dashboard = user ? roleDashboard(user) : "/";
  const checkApplication = !!user && isStaffEmail(user.email) && !dashboard.startsWith("/admin/") && !dashboard.startsWith("/mover/");
  const application = useQuery<StaffApplicationStatus>({
    queryKey: ["/api/staff-access/status"],
    enabled: checkApplication && !auth.identityError, retry: false, staleTime: 0, retryOnMount: false,
  });
  let requested: string | null = null;
  try { requested = window.sessionStorage.getItem("launch_return_to"); } catch { /* Storage can be unavailable. */ }
  const ready = !auth.isLoading && !!user && (!checkApplication || application.isSuccess);
  const applicationWaiting = ["pending", "denied"].includes(application.data?.application?.status || "");
  const destination = user ? applicationWaiting && checkApplication ? "/staff-access" : postSignInPath(user, requested) : "/";
  useEffect(() => {
    if (ready) {
      try { window.sessionStorage.removeItem("launch_return_to"); } catch { /* Navigation still works without storage. */ }
    }
  }, [ready, destination]);
  if (auth.isLoading || (auth.clerkSignedIn && !user && !auth.identityError) || (checkApplication && application.isLoading))
    return <div role="status" className="flex min-h-screen items-center justify-center">Cargando tu espacio de trabajo…</div>;
  if (!auth.clerkSignedIn) return <Redirect to="/sign-in" replace />;
  if (auth.identityError) return <IdentityAccessStatus />;
  if (checkApplication && application.isError) return <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4">
    <p>No pudimos consultar tu acceso. Tu sesión sigue activa.</p>
    <button onClick={() => void application.refetch()}>Volver a intentar</button>
  </div>;
  return <Redirect to={destination} replace />;
}
