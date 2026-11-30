// Disposable-database browser entry. Never part of the application router.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { PartnerCompanyProvider } from "../../client/src/contexts/PartnerCompanyContext";
import { Route, Switch } from "wouter";
import { queryClient } from "../../client/src/lib/queryClient";
import { AdminCompaniesUsers } from "../../client/src/pages/admin/AdminCompaniesUsers";
import AdminCompanyDetails from "../../client/src/pages/admin/AdminCompanyDetails";
import AdminUserDetails from "../../client/src/pages/admin/AdminUserDetails";
import { SuperAdminDelete } from "../../client/src/components/admin/SuperAdminDelete";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("en");
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={queryClient}><PartnerCompanyProvider><main className="mx-auto max-w-5xl p-4">
    <Switch>
      <Route path="/admin/dashboard/companies/:companyId" component={AdminCompanyDetails} />
      <Route path="/admin/dashboard/users/:userId" component={AdminUserDetails} />
      <Route path="/admin/dashboard/quotes/:id">{params => <><h1>Disposable quote</h1><SuperAdminDelete kind="quotes" id={params.id} /></>}</Route>
      <Route><AdminCompaniesUsers /></Route>
    </Switch>
  </main><Toaster /></PartnerCompanyProvider></QueryClientProvider></ClerkProvider>,
);
