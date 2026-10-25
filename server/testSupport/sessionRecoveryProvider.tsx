// Synthetic provider only. No credentials, mail or real Clerk requests.
import React, { createContext, useContext, useEffect, useState } from "react";
const Context = createContext<any>(null);
export function ClerkProvider({ children }: any) {
  const [state, setState] = useState<any>({ isLoaded: false, isSignedIn: false, sessionId: null });
  useEffect(() => {
    (window as any).__provider = setState;
    fetch("/__fixture/provider").then(r => r.json()).then(setState);
  }, []);
  const value = { ...state, session: state.sessionId ? { reload: async () => {
    const res = await fetch("/__fixture/reload"); if (!res.ok) throw new Error("Provider unavailable");
  } } : null,
    signOut: async (callback: any, options: any) => {
      const res = await fetch("/__fixture/sign-out", { method: "POST", body: JSON.stringify(options || callback) });
      if (!res.ok) throw new Error("Provider unavailable");
      setState({ isLoaded: true, isSignedIn: false, sessionId: null });
      if (typeof callback === "function") await callback();
    },
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const useAuth = () => useContext(Context);
export const useClerk = useAuth;
export const UserProfile = () => <div data-testid="account-settings">Intentional secure account settings</div>;
export const SignIn = () => <div>Synthetic sign-in</div>;
export const SignUp = SignIn;
export const AuthenticateWithRedirectCallback = SignIn;
