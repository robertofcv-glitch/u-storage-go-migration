import { useEffect, useState } from "react";
import { Redirect } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { dispatchRequest } from "@/components/mover/dispatchApi";
import { isExplicitNonPartnerReturn, isPartnerInvitationReturn, partnerMembershipLanding, postSignInPath } from "@/lib/authRedirect";
import { partnerLanding } from "@shared/partnerAccess";
import { hasPlatformInvitationReturn } from "@/lib/platformInvitationContext";

type PartnerMembershipResponse = {
  activeCompanyId?: string | null;
  companies?: Array<{ company: { id: string }; membership: { role: string; status: string } }>;
};

export function PostSignInRedirect() {
  const auth = useAuth();
  const [requested] = useState<string | null>(() => {
    if (hasPlatformInvitationReturn()) return "/admin-invitation";
    try { return window.sessionStorage.getItem("launch_return_to"); } catch { return null; }
  });
  const isStaff = !!auth.user && postSignInPath(auth.user, null).startsWith("/admin/");
  const invitationReturn = isPartnerInvitationReturn(requested);
  const explicitNonPartner = !!auth.user && isExplicitNonPartnerReturn(auth.user, requested);
  const partnerLookup = useQuery<PartnerMembershipResponse>({
    queryKey: ["post-signin-partner-memberships", auth.user?.id],
    queryFn: ({ signal }) => dispatchRequest<PartnerMembershipResponse>("/api/partner/companies", { signal }),
    enabled: !!auth.user && requested !== "/admin-invitation" && !isStaff && !invitationReturn && !explicitNonPartner,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const partnerMembership = partnerLookup.data;
  const activeMembership = partnerMembership?.companies?.find(item =>
    item.company.id === partnerMembership.activeCompanyId && item.membership.status === "active");
  const requestedMoverPath = !!requested && /^\/mover\/dashboard(?:\/|$)/.test(requested);
  let destination = auth.user ? postSignInPath(auth.user, requested) : "/";
  if (auth.user && requestedMoverPath && !isStaff && partnerMembership) {
    if (activeMembership) {
      destination = postSignInPath(auth.user, requested, activeMembership.membership.role);
      if (destination === postSignInPath(auth.user, null)) destination = partnerLanding(activeMembership.membership.role);
    }
    else if ((partnerMembership.companies || []).some(item => item.membership.status === "active")) {
      const allowedRole = partnerMembership.companies?.find(item => item.membership.status === "active" && postSignInPath(auth.user!, requested, item.membership.role) === requested)?.membership.role;
      destination = allowedRole ? postSignInPath(auth.user, requested, allowedRole) : "/mover/dashboard";
    }
  } else if (auth.user && !requestedMoverPath && !invitationReturn && !explicitNonPartner && !isStaff && partnerLookup.data) {
    destination = partnerMembershipLanding(partnerLookup.data) || postSignInPath(auth.user, requested);
  }
  useEffect(() => {
    if (!auth.isLoading && auth.user && requested !== "/admin-invitation") {
      try { window.sessionStorage.removeItem("launch_return_to"); } catch { /* Navigation still works. */ }
    }
  }, [auth.isLoading, auth.user, requested]);
  // The invitation owns local-identity recovery and must survive permission-scope
  // remounts. Do not consume its return intent or divert to customer onboarding.
  if (auth.clerkSignedIn && requested === "/admin-invitation")
    return <Redirect to="/admin-invitation" replace />;
  if (auth.isLoading || (auth.clerkSignedIn && !auth.user && !auth.identityError))
    return <div role="status" className="flex min-h-screen items-center justify-center">Cargando tu espacio de trabajo…</div>;
  if (!auth.clerkSignedIn) return <Redirect to={requested === "/admin-invitation" ? "/sign-in?invitation=admin" : "/sign-in"} replace />;
  if (auth.identityError) return <IdentityAccessStatus />;
  if (auth.user && partnerLookup.isLoading && !isStaff && !invitationReturn && !explicitNonPartner)
    return <div role="status" className="flex min-h-screen items-center justify-center">Verificando acceso a empresas…</div>;
  // A pending/denied staff application does not revoke an ordinary client's access.
  return <Redirect to={destination} replace />;
}
