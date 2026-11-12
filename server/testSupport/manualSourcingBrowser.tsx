import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AdminCommercialLifecycle } from "../../client/src/components/quote/AdminCommercialLifecycle";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
function Fixture() {
  const quote = useQuery({ queryKey: ["/api/admin/quotes/manual-fixture"],
    queryFn: async () => (await fetch("/api/admin/quotes/manual-fixture")).json() });
  return quote.data && <AdminCommercialLifecycle quoteId="manual-fixture" quote={quote.data} lang="es" />;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <main className="mx-auto max-w-4xl space-y-4 p-4">
      <Fixture />
    </main>
  </QueryClientProvider>,
);
