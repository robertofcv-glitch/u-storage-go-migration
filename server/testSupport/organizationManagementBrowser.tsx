// Isolated rendered fixture; not registered in the application's router.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { Route, Switch } from "wouter";
import { AdminCompaniesUsers } from "../../client/src/pages/admin/AdminCompaniesUsers";
import AdminCompanyDetails from "../../client/src/pages/admin/AdminCompanyDetails";
import AdminUserDetails from "../../client/src/pages/admin/AdminUserDetails";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false,
  queryFn: async ({ queryKey, signal }) => {
    const res = await fetch(String(queryKey[0]), { signal });
    if (!res.ok) throw new Error("Synthetic request failed");
    return res.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <ClerkProvider><QueryClientProvider client={client}><main className="mx-auto max-w-5xl p-4">
    <Switch>
      <Route path="/admin/dashboard/companies/:companyId" component={AdminCompanyDetails} />
      <Route path="/admin/dashboard/users/:userId" component={AdminUserDetails} />
      <Route><AdminCompaniesUsers /></Route>
    </Switch>
  </main><Toaster /></QueryClientProvider></ClerkProvider>,
);
