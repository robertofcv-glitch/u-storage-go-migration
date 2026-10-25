import { useEffect, useMemo, type ReactNode } from "react";
import { useAuth } from "@clerk/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/queryClient";

/** Every provider session owns a separate cache and mounted private tree. */
export function SessionQueries({ children }: { children: ReactNode }) {
  const { isSignedIn, sessionId } = useAuth();
  const scope = isSignedIn ? sessionId : null;
  const client = useMemo(() => createQueryClient(), [scope]);
  useEffect(() => () => { void client.cancelQueries(); client.clear(); }, [client]);
  return <QueryClientProvider client={client}><SessionTree key={scope ?? "signed-out"}>{children}</SessionTree></QueryClientProvider>;
}

function SessionTree({ children }: { children: ReactNode }) { return <>{children}</>; }
