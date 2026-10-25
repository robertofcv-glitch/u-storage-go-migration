// Synthetic fixture only; application authentication and routes are unchanged.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import i18n from "../../client/src/lib/i18n";
import { OrganizationRelationships } from "../../client/src/components/admin/OrganizationRelationships";
import { AccountIdentity } from "../../client/src/components/AccountIdentity";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
const accounts = [
  { id: "owner", fullName: "Same Name", email: "owner@example.test" },
  { id: "member", fullName: "Same Name", email: "member@example.test" },
];
createRoot(document.getElementById("root")!).render(<ClerkProvider><QueryClientProvider client={client}>
  <main className="min-w-0 p-4">
    <AccountIdentity account={{ email: "nameless@example.test" }} />
    <AccountIdentity account={{ fullName: "Missing Email" }} />
    <AccountIdentity pending invitedEmail="invited@example.test" />
    <OrganizationRelationships context="company" companyId="company" companyName="Business name"
      companyClassification="both" memberships={[
        ...accounts.map((user, i) => ({ user, membership: {
          id: `${user.id}-membership`, companyId: "company", userId: user.id, role: i ? "admin" : "owner", status: "active",
        }, company: { id: "company", name: "Business name" } })),
        { membership: { id: "pending", companyId: "company", status: "invited", invitedEmail: "invited@example.test", role: "viewer" },
          company: { id: "company", name: "Business name" } },
      ]} />
  </main>
</QueryClientProvider></ClerkProvider>);
