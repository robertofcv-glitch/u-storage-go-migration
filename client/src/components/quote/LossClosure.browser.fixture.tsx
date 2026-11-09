import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import "@/index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
const language = new URLSearchParams(window.location.search).get("lang") === "es" ? "es" : "en";
function Fixture() {
  return <QueryClientProvider client={queryClient}>
    <main className="min-h-[100dvh] space-y-8 bg-background p-4 sm:p-8">
      <section aria-label="Sales list action" className="rounded-xl border bg-card p-4">
        <h1 className="mb-3 font-semibold">Sales list row · MS-504-A</h1>
        <LossClosureControl quoteId="list-504" lang={language} customer="Marina Solís" reference="MS-504-A" compact />
      </section>
      <section aria-label="Quote detail action" className="rounded-xl border bg-card p-4">
        <h2 className="mb-3 font-semibold">Quote detail · MS-504-B</h2>
        <LossClosureControl quoteId="detail-504" lang={language} customer="Rafael Ibarra" reference="MS-504-B" />
      </section>
    </main>
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
