import { useClientCompanies } from "@/hooks/useClientCompanies";
import { useLocation, Redirect } from "wouter";
import { Loader2 } from "lucide-react";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { COMMUNICATION_SETTINGS_ROUTE, isLegacyCommunicationSettingsLink } from "@shared/communicationAccess";
import { PLATFORM_ADMIN_ROLE_VALUES } from "@shared/platformAdmin";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { roleDashboard } from "@/lib/authRedirect";
import { partnerLanding, partnerPathAllowed, partnerProfileAccessRevoked } from "@shared/partnerAccess";
import { AdminRoleRecovery } from "@/components/admin/AdminRoleRecovery";
import { allowedAdminDestination } from "@/lib/adminDestination";

interface UserWithRoles {
  id: string;
  email: string;
  fullName?: string;
  userType?: string;
  roles?: { role: string; isActive?: boolean }[];
  platformRoles?: string[];
  effectivePermissions?: string[];
}

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles: string[];
  redirectTo?: string;
  allowCompanyMembership?: boolean;
  allowClientCompanyMembership?: boolean;
}

export function ProtectedRoute({ children, allowedRoles, redirectTo = "/", allowCompanyMembership = false, allowClientCompanyMembership = false }: ProtectedRouteProps) {
  const [location] = useLocation();
  const company = usePartnerCompany();
  const identity = useCurrentIdentity();
  const { data, isLoading, error, isLoaded, isSignedIn, sessionId } = identity;
  const hasDirectRole = allowedRoles.some(role => [
    ...(data?.user?.roles?.filter(r => r.isActive !== false).map(r => r.role) || []),
    ...(data?.user?.platformRoles || []),
  ].includes(role));
  const clientCompanies = useClientCompanies(allowClientCompanyMembership && !hasDirectRole);

  if (!isLoaded || (isSignedIn && isLoading) || (allowCompanyMembership && company.loading) || (allowClientCompanyMembership && !hasDirectRole && clientCompanies.isLoading)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isSignedIn || error || !data?.user) {
    return isSignedIn ? <IdentityAccessStatus /> : <Redirect to={redirectTo} replace />;
  }

  if (allowCompanyMembership && company.error) {
    return <div role="alert" className="p-8">Could not verify company access. <button onClick={() => company.refetch()}>Try again</button></div>;
  }
  if (allowClientCompanyMembership && !hasDirectRole && clientCompanies.isError) {
    return <div role="alert" className="p-8">Could not verify company access. <button onClick={() => void clientCompanies.refetch()}>Try again</button></div>;
  }

  const isAdminPage = location.startsWith("/admin/dashboard");
  const operatorAccess = data.isImpersonated ? data.operatorAccess : data.user;
  const userRoles = isAdminPage && data.isImpersonated ? operatorAccess?.platformRoles || [] : [
    ...(data.user.roles?.filter(r => r.isActive !== false).map(r => r.role) || []),
    ...(data.user.platformRoles || []),
  ];

  const hasAccess = (isAdminPage && !!operatorAccess?.availablePlatformRoles?.length) || allowedRoles.some(role =>
    userRoles.includes(role)
  ) || (allowCompanyMembership && !!company.active)
    || (allowClientCompanyMembership && !!clientCompanies.data?.activeCompanyId);

  if (!hasAccess) {
    if (isAdminPage && data.isImpersonated) return <IdentityAccessStatus noAdminPages />;
    const defaultPath = roleDashboard(data.user);
    return <Redirect to={defaultPath} replace />;
  }

  const modulePermissions = operatorAccess?.effectivePermissions || [];
  if (isAdminPage && !operatorAccess?.activePlatformRole && operatorAccess?.availablePlatformRoles?.length) {
    return <AdminRoleRecovery roles={operatorAccess.availablePlatformRoles} />;
  }
  const accessLocation = location === "/admin/dashboard/communications" &&
    isLegacyCommunicationSettingsLink(window.location.search, window.location.hash)
    ? COMMUNICATION_SETTINGS_ROUTE : location;
  if (isAdminPage && !canAccessAdminPage(accessLocation, modulePermissions)) {
    const destination = allowedAdminDestination(modulePermissions, accessLocation);
    return destination ? <Redirect to={destination} replace /> : <IdentityAccessStatus noAdminPages />;
  }

  return <>{children}</>;
}

export function ClientRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['client', 'admin']}>
      {children}
    </ProtectedRoute>
  );
}

export function ClientCompanyRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['client', 'admin']} allowClientCompanyMembership>
      {children}
    </ProtectedRoute>
  );
}

export function MoverRoute({ children }: { children: React.ReactNode }) {
  return <PartnerMoverAccess>{children}</PartnerMoverAccess>;
}

function PartnerMoverAccess({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const company = usePartnerCompany();
  const identity = useCurrentIdentity();
  const user = identity.data?.user;
  if (!identity.isLoaded || (identity.isSignedIn && identity.isLoading) || company.loading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><div role="status" className="h-8 w-8 animate-pulse rounded-full bg-[#eadfea]" /></div>;
  }
  if (!identity.isSignedIn) return <Redirect to="/" replace />;
  if (identity.error || !user) return <IdentityAccessStatus />;
  if (user.partnerProfileSuspended || partnerProfileAccessRevoked(user.roles || [])) {
    return <div role="alert" className="p-8">Mover access was revoked / El acceso de Mover fue revocado.</div>;
  }
  if (company.error) return <div role="alert" className="p-8">{location.startsWith("/mover/dashboard") ? "Could not verify Mover access. Please try again." : "Mover access could not be verified."}<button type="button" className="ml-3 underline" onClick={() => company.refetch()}>Retry</button></div>;
  if (company.active && company.active.membership.status === "active") {
    const role = company.active.membership.role;
    return partnerPathAllowed(role, location) ? <>{children}</> : <Redirect to={partnerLanding(role)} />;
  }
  // This shell is also the authenticated, verified zero-company recovery
  // destination. Its content never mounts operational pages without a company.
  return <>{children}</>;
}

export function AdminRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['admin', ...PLATFORM_ADMIN_ROLE_VALUES, 'legacy_admin']}>
      {children}
    </ProtectedRoute>
  );
}
