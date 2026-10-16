// Test-only entry for the isolated browser harness, never an application route.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import i18n from "../../client/src/lib/i18n";
import { SuperAdminDelete } from "../../client/src/components/admin/SuperAdminDelete";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Fixture() {
  const [deleted, setDeleted] = useState("");
  return <QueryClientProvider client={queryClient}>
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">Synthetic admin deletion fixture</h1>
      {(["quotes", "users", "companies"] as const).map(kind =>
        <section key={kind} data-delete-kind={kind}><SuperAdminDelete kind={kind} id={`synthetic-${kind}`}
          onDeleted={() => setDeleted(kind)} /></section>)}
      <p data-testid="deleted-kind">{deleted}</p><Toaster />
    </main>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
