import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AdminCommercialLifecycle } from "./AdminCommercialLifecycle";
import i18n from "@/lib/i18n";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
void i18n.changeLanguage("en");
function Fixture() {
  const [id, setId] = useState(new URLSearchParams(location.search).get("quoteId") || "review-one");
  const [tab, setTab] = useState<"stage" | "details" | "finance">("stage");
  const q = useQuery({ queryKey: [`/api/admin/quotes/${id}`],
    queryFn: async () => (await fetch(`/api/admin/quotes/${id}`)).json() });
  const warmReview = new URLSearchParams(location.search).has("warmReview");
  const review = useQuery({ queryKey: [`/api/admin/quotes/${id}/final-review`], enabled: warmReview,
    queryFn: async () => (await fetch(`/api/admin/quotes/${id}/final-review`)).json() });
  return <main><button onClick={() => setId(id === "review-one" ? "review-two" : "review-one")}>Switch quote</button>
    <button onClick={() => setTab("details")}>Show details</button>
    <button onClick={() => setTab("stage")}>Show stage</button>
    <button onClick={() => setTab("finance")}>Show finance</button>
    {q.data && (!warmReview || review.isSuccess) && <AdminCommercialLifecycle key={id} quoteId={id} quote={q.data.quote || q.data} lang="en" activeTab={tab} />}</main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>);
