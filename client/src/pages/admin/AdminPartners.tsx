import { useRoute } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { MoversDirectory } from "./movers/MoversDirectory";
import { MoverWorkspace } from "./movers/MoverWorkspace";

export function useMoverAccessScope() {
  const identity = useCurrentIdentity();
  const access = identity.data?.isImpersonated ? identity.data.operatorAccess : identity.data?.user;
  return JSON.stringify([
    identity.sessionId,
    identity.data?.user?.id,
    identity.data?.isImpersonated,
    access?.activePlatformRole,
    [...(access?.effectivePermissions || [])].sort(),
  ]);
}

export default function AdminPartners() {
  const [detailMatch, params] = useRoute("/admin/dashboard/partners/:partnerId");
  const scope = useMoverAccessScope();
  return detailMatch && params?.partnerId
    ? <MoverWorkspace key={`${params.partnerId}:${scope}`} partnerId={params.partnerId} scope={scope} />
    : <MoversDirectory key={scope} scope={scope} />;
}
