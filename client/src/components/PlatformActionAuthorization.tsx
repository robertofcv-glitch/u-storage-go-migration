import { createContext, useContext, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { canCaptureAssistedQuotes, hasPlatformManagement, hasPlatformPermission } from "@shared/platformAdmin";

/** Explicit UI intent, not an authority inferred from button text or role names.
 * Shared customer/Mover controls retain their independent domain authorization. */
export function PlatformActionAuthorization({ action, render }: {
  action: string; render: (allowed: boolean) => ReactNode;
}) {
  const [location] = useLocation();
  const policy = useContext(PlatformPolicyContext);
  if (!location.startsWith("/admin/")) return render(true);
  if (policy) return render(policy.verified && permitted(policy.permissions, action));
  return <StaffAction action={action} render={render} />;
}
export const PlatformPolicyContext = createContext<{ verified: boolean; permissions: string[] } | null>(null);
function permitted(permissions: string[], action: string) {
  if (action === "capability:quotes:assisted") return canCaptureAssistedQuotes(permissions);
  if (["capability:quotes:finance", "capability:quotes:supervise"].includes(action))
    return hasPlatformManagement(permissions, "action:quotes:manage") && hasPlatformPermission(permissions, action);
  if (["action:communications_content:manage", "action:communications_inbox:manage"].includes(action))
    return hasPlatformManagement(permissions, action) || hasPlatformManagement(permissions, "action:communications:manage");
  return action.startsWith("action:") ? hasPlatformManagement(permissions, action) : hasPlatformPermission(permissions, action);
}
function StaffAction({ action, render }: { action: string; render: (allowed: boolean) => ReactNode }) {
  const { data: sessionData, error: identityError } = useCurrentIdentity();
  const access = sessionData?.isImpersonated ? sessionData.operatorAccess : sessionData?.user;
  const permissions = access?.effectivePermissions || [];
  return render(!identityError && permitted(permissions, action));
}
