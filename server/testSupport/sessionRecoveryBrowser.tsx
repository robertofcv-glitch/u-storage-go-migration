import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/react";
import { Route, Switch, Link, useLocation, Router } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { SessionRecoveryBoundary } from "../../client/src/components/SessionRecoveryBoundary";
import { SessionQueries } from "../../client/src/components/SessionQueries";
import { ProtectedRoute, MoverRoute, AdminRoute } from "../../client/src/components/ProtectedRoute";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import ManagedAccount from "../../client/src/pages/ManagedAccount";
import { useAuth } from "../../client/src/hooks/useAuth";
import { useCurrentIdentity } from "../../client/src/hooks/useAuth";
import { apiRequest } from "../../client/src/lib/queryClient";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

void i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
function IdentityObserver() {
  const identity = useCurrentIdentity();
  (window as any).__readIdentity = identity.refetch;
  (window as any).__identityUser = identity.data?.user?.id;
  return null;
}
function Private() {
  const [details, setDetails] = useState(false);
  const query = useQuery({ queryKey: ["/api/private"] });
  const mutation = useMutation({ mutationFn: () => apiRequest("POST", "/api/write"),
    onSuccess: () => { (window as any).__writeSuccess = true; } });
  return <section data-testid="private"><h1>Private workspace</h1>
    <div>{query.data ? "PRIVATE CACHE" : "Loading"}</div>
    <button onClick={() => setDetails(true)}>Open private details</button>
    {details && <dialog open><input aria-label="Private draft" defaultValue="PRIVATE FORM" /></dialog>}
    <button onClick={() => mutation.mutate()}>Save</button>
    <button onClick={() => void query.refetch()}>Refresh private</button>
  </section>;
}
function Public() {
  const auth = useAuth();
  return <main><h1>U-Storage Go</h1><div>{auth.clerkSignedIn ? "Signed in" : "Logged out"}</div><Link href="/sign-in">Sign in</Link></main>;
}
function Login() {
  const [, navigate] = useLocation();
  return <button onClick={async () => {
    await fetch("/__fixture/login", { method: "POST" });
    (window as any).__provider({ isLoaded: true, isSignedIn: true, sessionId: "new" });
    navigate("/dashboard");
  }}>Deliberate login</button>;
}
createRoot(document.getElementById("root")!).render(<Router base={import.meta.env.BASE_URL.replace(/\/$/, "")}><ClerkProvider publishableKey="pk_test_c3ludGhldGljLmV4YW1wbGUuY29tJA">
  <SessionRecoveryBoundary><SessionQueries><IdentityObserver /><IdentityObserver /><PartnerCompanyProvider><Switch>
    <Route path="/" component={Public} />
    <Route path="/sign-in" component={Login} />
    <Route path="/account/*?" component={ManagedAccount} />
    <Route path="/dashboard/*?"><ProtectedRoute allowedRoles={["client"]}><Private /></ProtectedRoute></Route>
    <Route path="/mover/dashboard/*?"><MoverRoute><Private /></MoverRoute></Route>
    <Route path="/admin/dashboard/*?"><AdminRoute><Private /></AdminRoute></Route>
    <Route><div>Explicit public continuation</div></Route>
  </Switch></PartnerCompanyProvider></SessionQueries></SessionRecoveryBoundary>
</ClerkProvider></Router>);
