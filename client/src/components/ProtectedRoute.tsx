import { useClientCompanies } from "@/hooks/useClientCompanies";
import { useLocation, Redirect } from "wouter";
import { Loader2 } from "lucide-react";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { PLATFORM_ADMIN_ROLE_VALUES } from "@shared/platformAdmin";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { roleDashboard } from "@/lib/authRedirect";
import { partnerLanding, partnerPathAllowed, partnerProfileAccessRevoked } from "@shared/partnerAccess";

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

  const hasAccess = allowedRoles.some(role =>
    userRoles.includes(role)
  ) || (allowCompanyMembership && !!company.active)
    || (allowClientCompanyMembership && !!clientCompanies.data?.activeCompanyId);

  if (!hasAccess) {
    const defaultPath = roleDashboard(data.user);
    return <Redirect to={defaultPath} />;
  }

  const modulePermissions = operatorAccess?.effectivePermissions || [];
  if (isAdminPage && !canAccessAdminPage(location, modulePermissions)) {
    // Do not redirect back to a dashboard the role may also be unable to see.
    return <div role="alert" className="p-8">Access denied. Your workspace role cannot access this module.</div>;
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
  const directPartner = !!user?.roles?.some(item => item.isActive !== false && item.role === "mover")
    || !!user?.platformRoles?.includes("admin");
  if (!identity.isLoaded || (identity.isSignedIn && identity.isLoading) || company.loading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><div role="status" className="h-8 w-8 animate-pulse rounded-full bg-[#eadfea]" /></div>;
  }
  if (!identity.isSignedIn) return <Redirect to="/" replace />;
  if (identity.error || !user) return <IdentityAccessStatus />;
  if (partnerProfileAccessRevoked([...(user.roles || []), ...(user.platformRoles || []).map(role => ({ role, isActive: true }))])) {
    return <div role="alert" className="p-8">Mover access was revoked / El acceso de Mover fue revocado.</div>;
  }
  if (company.error) return <div role="alert" className="p-8">{location.startsWith("/mover/dashboard") ? "Could not verify Mover access. Please try again." : "Mover access could not be verified."}<button type="button" className="ml-3 underline" onClick={() => company.refetch()}>Retry</button></div>;
  if (company.active && (directPartner || company.active.membership.status === "active")) {
    const role = company.active.membership.role;
    return partnerPathAllowed(role, location) ? <>{children}</> : <Redirect to={partnerLanding(role)} />;
  }
  if (!company.active && (company.companies.length > 0 || directPartner)) return <>{children}</>;
  return <Redirect to={roleDashboard(user)} />;
}

export function AdminRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['admin', ...PLATFORM_ADMIN_ROLE_VALUES, 'legacy_admin']}>
      {children}
    </ProtectedRoute>
  );
}
