import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DirectInternalAccess } from "@/components/admin/DirectInternalAccess";
import i18n from "@/lib/i18n";

void i18n.changeLanguage("en");

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const params = new URLSearchParams(window.location.search);
const person = params.get("entry") === "person";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <main className="min-h-[100dvh] bg-[#f6f1f4] p-4 sm:p-8">
      <DirectInternalAccess
        personId={person ? "account-1" : undefined}
        initialSearch={params.get("grantSearch") || ""}
        legacyPanel={<div data-testid="established-role-editor" className="rounded-lg border p-3">Established role editor</div>}
      />
    </main>
  </QueryClientProvider>,
);
