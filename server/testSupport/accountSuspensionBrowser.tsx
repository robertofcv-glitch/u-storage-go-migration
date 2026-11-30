import React from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/react";
import { Route, Switch } from "wouter";
import { SessionQueries } from "../../client/src/components/SessionQueries";
import { IdentityGate } from "../../client/src/components/AuthorizationBoundary";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { SessionRecoveryBoundary } from "../../client/src/components/SessionRecoveryBoundary";
import { AdminCompaniesUsers } from "../../client/src/pages/admin/AdminCompaniesUsers";
import AdminUserDetails from "../../client/src/pages/admin/AdminUserDetails";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><SessionRecoveryBoundary><SessionQueries><IdentityGate><PartnerCompanyProvider>
    <Switch>
      <Route path="/admin/dashboard/users/:userId" component={AdminUserDetails} />
      <Route path="/admin/dashboard/usuarios" component={AdminCompaniesUsers} />
      <Route><h1>Trabajo privado sintético</h1><button onClick={() => fetch("/api/private/write", { method: "POST" })}>Guardar trabajo</button></Route>
    </Switch>
  </PartnerCompanyProvider></IdentityGate><Toaster /></SessionQueries></SessionRecoveryBoundary></ClerkProvider>,
);
