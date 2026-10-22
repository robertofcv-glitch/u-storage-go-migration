import { useEffect } from "react";
import { Redirect } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { postSignInPath } from "@/lib/authRedirect";

export function PostSignInRedirect() {
  const auth = useAuth();
  let requested: string | null = null;
  try { requested = window.sessionStorage.getItem("launch_return_to"); } catch { /* Optional navigation hint. */ }
  const destination = auth.user ? postSignInPath(auth.user, requested) : "/";
  useEffect(() => {
    if (!auth.isLoading && auth.user) {
      try { window.sessionStorage.removeItem("launch_return_to"); } catch { /* Navigation still works. */ }
    }
  }, [auth.isLoading, auth.user, destination]);
  if (auth.isLoading || (auth.clerkSignedIn && !auth.user && !auth.identityError))
    return <div role="status" className="flex min-h-screen items-center justify-center">Cargando tu espacio de trabajo…</div>;
  if (!auth.clerkSignedIn) return <Redirect to="/sign-in" replace />;
  if (auth.identityError) return <IdentityAccessStatus />;
  // A pending/denied staff application does not revoke an ordinary client's access.
  return <Redirect to={destination} replace />;
}
