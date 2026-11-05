import { Redirect } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { canReadCommunicationInbox } from "@shared/communicationAccess";

export default function AdminWhatsAppInboxRedirect() {
  const identity = useCurrentIdentity();
  const permissions = identity.data?.isImpersonated
    ? identity.data.operatorAccess?.effectivePermissions || []
    : identity.data?.user?.effectivePermissions || [];

  if (identity.isLoading) return <div className="workspace-skeleton h-16 animate-pulse rounded-lg" />;
  return <Redirect to={canReadCommunicationInbox(permissions)
    ? "/admin/dashboard/inbox"
    : "/admin/dashboard/whatsapp-inbox/legacy"} />;
}
