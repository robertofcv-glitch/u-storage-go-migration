// Imported only by the isolated browser test's Vite alias. This models the
// provider, not Clerk's actual hosted verification/recovery screens.
import React, { createContext, useContext, useEffect, useState } from "react";
const Context = createContext<any>(null);
export function ClerkProvider({children}: any) {
  const [state,setState] = useState({isLoaded:false,isSignedIn:false,sessionId:null});
  useEffect(()=>{fetch("/__fixture/provider-session").then(r=>r.json()).then(setState);},[]);
  useEffect(() => {
    (window as any).fixtureSession = (next: any) => setState(next);
    return () => { delete (window as any).fixtureSession; };
  }, []);
  return <Context.Provider value={{...state, signOut:async({redirectUrl}:any={})=>{
    await fetch("/__fixture/sign-out",{method:"POST"});
    setState({isLoaded:true,isSignedIn:false,sessionId:null});
    location.assign(redirectUrl||"/");
  }}}>{children}</Context.Provider>;
}
export const useAuth = () => useContext(Context);
export const useClerk = () => useContext(Context);
export const SignIn = () => <div data-testid="controlled-sign-in">Controlled provider — no real email verification</div>;
export const SignUp = SignIn;
export const AuthenticateWithRedirectCallback = SignIn;
export const UserProfile = () => <div>Controlled provider account — no real email verification</div>;
