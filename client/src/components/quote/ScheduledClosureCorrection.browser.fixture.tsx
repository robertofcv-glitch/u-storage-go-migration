import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ScheduledClosureCorrection } from "./ScheduledClosureCorrection";
import "@/index.css";
const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={cache}>
  <main className="p-6"><h1>Cerrada – Programada</h1><ScheduledClosureCorrection quoteId={new URLSearchParams(location.search).get("quoteId") || "correction-quote"} /></main>
</QueryClientProvider>);
