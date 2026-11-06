import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/queryClient";
import type { CurrentIdentity } from "@/hooks/useAuth";

const AuthorizationCacheContext = createContext<((key: readonly unknown[], identity: CurrentIdentity) => void) | null>(null);
export const useRetireAuthorizationCache = () => useContext(AuthorizationCacheContext);

/** Every provider session owns a separate cache and mounted private tree. */
export function SessionQueries({ children }: { children: ReactNode }) {
  const { isSignedIn, sessionId } = useAuth();
  const scope = isSignedIn ? sessionId : null;
  return <SessionTree key={scope ?? "signed-out"}>{children}</SessionTree>;
}

function SessionTree({ children }: { children: ReactNode }) {
  const [{ client, generation }, setCache] = useState(() => ({ client: createQueryClient(), generation: 0 }));
  useEffect(() => () => { void client.cancelQueries(); client.clear(); }, [client]);
  const retire = (key: readonly unknown[], identity: CurrentIdentity) => {
    // A late mutation can still call setQueryData on its captured client. Give
    // the new authorization scope a different client, not just an emptied cache.
    const next = createQueryClient();
    next.setQueryData(key, identity);
    void client.cancelQueries();
    client.clear();
    setCache({ client: next, generation: generation + 1 });
  };
  return <AuthorizationCacheContext.Provider value={retire}>
    <QueryClientProvider client={client}><ScopedTree key={generation}>{children}</ScopedTree></QueryClientProvider>
  </AuthorizationCacheContext.Provider>;
}
function ScopedTree({ children }: { children: ReactNode }) { return <>{children}</>; }
