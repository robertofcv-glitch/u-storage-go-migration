import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { LossClosureControl } from "@/components/quote/LossClosureControl";
import { QuoteViews, type SalesQuoteRow } from "@/components/quote/sales/QuoteViews";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toaster";
import "@/index.css";

const language = new URLSearchParams(window.location.search).get("lang") === "es" ? "es" : "en";
function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
}

function Workspace({ onNewSession }: { onNewSession: () => void }) {
  const [view, setView] = useState<"list" | "board">("list");
  const [opened, setOpened] = useState("");
  const quotes = useQuery<SalesQuoteRow[]>({
    queryKey: ["/api/admin/quotes"],
    queryFn: async () => {
      const response = await fetch("/api/admin/quotes", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load the fixture quote collection.");
      const result = await response.json();
      return result.quotes;
    },
  });
  return <main className="sales-workspace min-h-[100dvh] space-y-4 bg-background p-3 sm:p-6">
    <h1 id="sales-title" tabIndex={-1} className="text-xl font-bold">Sales opportunities</h1>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={() => setView("list")}>List</Button>
      <Button type="button" variant="outline" onClick={() => setView("board")}>Kanban</Button>
      <Button type="button" variant="outline" onClick={onNewSession}>New session</Button>
    </div>
    <p data-testid="opened-quote" aria-live="polite">{opened}</p>
    <p data-testid="quote-count">{quotes.data?.length ?? 0}</p>
    {quotes.isError
      ? <p role="alert">Unable to load quotes.</p>
      : quotes.isPending
        ? <div role="status" className="workspace-skeleton h-10 w-full" />
        : <QuoteViews
          quotes={quotes.data || []}
          spanish={language === "es"}
          view={view}
          onOpen={id => setOpened(id)}
          onLossClose={quote => <span onClick={event => event.stopPropagation()}>
            <LossClosureControl quoteId={quote.id} lang={language} customer={quote.contactName || undefined} reference={quote.quoteNumber || undefined} compact />
          </span>}
        />}
  </main>;
}

function Fixture() {
  const [session, setSession] = useState(() => ({ client: createClient(), id: 0 }));
  const startNewSession = () => setSession(current => ({ client: createClient(), id: current.id + 1 }));
  return <QueryClientProvider client={session.client}>
    <Workspace key={session.id} onNewSession={startNewSession} />
    <Toaster />
  </QueryClientProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
