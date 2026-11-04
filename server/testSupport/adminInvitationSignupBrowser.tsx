import React from "react";
import { createRoot } from "react-dom/client";
import { Switch, Route, useLocation } from "wouter";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import ManagedSignIn from "../../client/src/pages/ManagedSignIn";
import AdminInvitation from "../../client/src/pages/AdminInvitation";
import { PostSignInRedirect } from "../../client/src/components/PostSignInRedirect";
import { useAuth } from "../../client/src/hooks/useAuth";
import { SessionQueries } from "../../client/src/components/SessionQueries";
import "../../client/src/index.css";

const i18n = createInstance();
await i18n.init({ lng: "en", resources: {} });
function Fixture() {
  const [location] = useLocation();
  const auth = useAuth();
  // Exercise the permission-scope remount which the real IdentityGate performs,
  // without mounting unrelated dashboard modules or external services.
  const scope = JSON.stringify([auth.user?.id, auth.user?.effectivePermissions]);
  return <Switch key={scope}>
    <Route path="/sign-up/*?"><ManagedSignIn signup /></Route>
    <Route path="/sign-in/*?"><ManagedSignIn /></Route>
    <Route path="/auth/continue"><PostSignInRedirect /></Route>
    <Route path="/admin-invitation"><AdminInvitation /></Route>
    <Route><div data-testid="destination">{location}</div></Route>
  </Switch>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18n}>
  <SessionQueries><Fixture /></SessionQueries>
</I18nextProvider>);
