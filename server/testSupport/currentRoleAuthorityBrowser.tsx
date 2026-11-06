// Isolated synthetic identity transport; production components stay unchanged.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { SessionQueries } from "../../client/src/components/SessionQueries";
import { IdentityGate } from "../../client/src/components/AuthorizationBoundary";
import { useAuth } from "../../client/src/hooks/useAuth";
import { Button } from "../../client/src/components/ui/button";
import { canAccessAdminPage } from "../../shared/adminPageAccess";
import { getAdminSidebarLinks } from "../../client/src/lib/adminSidebar";
import { canSeeAdminLink } from "../../shared/adminPageAccess";
import AdminPlatformRoles from "../../client/src/pages/admin/AdminPlatformRoles";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

function Recipient() {
  const { user } = useAuth(), client = useQueryClient();
  const permissions = user?.effectivePermissions || [];
  const [draft, setDraft] = useState("");
  const allowed = canAccessAdminPage("/admin/dashboard/quotes", permissions);
  const protectedQuery = useQuery({ queryKey: ["/protected"], enabled: allowed,
    queryFn: async () => (await fetch("/protected")).json() }); // Deliberately ignores cancellation.
  const staleMutation = useMutation({ mutationFn: async () => {
    await new Promise(resolve => setTimeout(resolve, 1800));
    return "late mutation result";
  }, onSuccess: result => client.setQueryData(["/protected"], result) });
  return <main>
    <nav>{getAdminSidebarLinks("en").filter(link => canSeeAdminLink(link, permissions)).map(link =>
      <a key={link.href} href={link.href}>{link.label}</a>)}</nav>
    {allowed ? <section><h1>Protected quotes</h1><output>{String(protectedQuery.data || "")}</output>
      <input aria-label="Unsaved quote" value={draft} onChange={event => setDraft(event.target.value)} />
      <Button platformAction="action:quotes:manage"
        onClick={() => void fetch("/command", { method: "POST" })}>Manage quote</Button>
      <button onClick={() => staleMutation.mutate()}>Start late work</button>
      <button onClick={() => void client.invalidateQueries({ queryKey: ["/protected"] })}>Start late query</button>
    </section> : <p role="alert">Access changed. Choose an available section.</p>}
  </main>;
}
await i18n.changeLanguage("en");
createRoot(document.getElementById("root")!).render(<SessionQueries>
  <IdentityGate>{(window as any).__authorityActor === "root" ? <AdminPlatformRoles /> : <Recipient />}</IdentityGate>
  <Toaster />
</SessionQueries>);
