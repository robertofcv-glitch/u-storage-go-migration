import { useQuery } from "@tanstack/react-query";
import { useLocation, Redirect } from "wouter";
import { Loader2 } from "lucide-react";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { canAccessAdminPage } from "@shared/adminPageAccess";
import { PLATFORM_ADMIN_ROLE_VALUES } from "@shared/platformAdmin";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";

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

export function ProtectedRoute({ children, allowedRoles, redirectTo = "/sign-in", allowCompanyMembership = false, allowClientCompanyMembership = false }: ProtectedRouteProps) {
  const [location] = useLocation();
  const company = usePartnerCompany();
  const identity = useCurrentIdentity();
  const { data, isLoading, error, isLoaded, isSignedIn, sessionId } = identity;
  const clientCompanies = useQuery<{ activeCompanyId: string | null }>({
    queryKey: ["/api/client/companies", sessionId ?? "signed-out"],
    queryFn: async () => {
      const response = await fetch("/api/client/companies", { credentials: "include" });
      if (!response.ok) return { activeCompanyId: null };
      return response.json();
    },
    enabled: allowClientCompanyMembership && !!data?.user,
    retry: false,
    staleTime: 30000,
  });

  if (!isLoaded || (isSignedIn && isLoading) || (allowCompanyMembership && company.loading) || (allowClientCompanyMembership && clientCompanies.isLoading)) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isSignedIn || error || !data?.user) {
    return isSignedIn ? <IdentityAccessStatus /> : <Redirect to={redirectTo} />;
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
    const defaultPath = userRoles.includes('admin') ? '/admin/dashboard' :
                        userRoles.includes('mover') ? '/mover/dashboard' :
                        userRoles.includes('client') ? '/dashboard' : '/';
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
  return (
    <ProtectedRoute allowedRoles={['mover', 'admin']} allowCompanyMembership>
      {children}
    </ProtectedRoute>
  );
}

export function AdminRoute({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute allowedRoles={['admin', ...PLATFORM_ADMIN_ROLE_VALUES, 'legacy_admin']}>
      {children}
    </ProtectedRoute>
  );
}
