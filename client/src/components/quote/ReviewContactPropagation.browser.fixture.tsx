import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ReviewContactPropagation } from "./ReviewContactPropagation";
import { GuidedReviewSteps, type GuidedStepId } from "./GuidedReviewSteps";
import { CommercialActionGuidance } from "./CommercialActionGuidance";
import { NuevaReviewAction } from "./NuevaReviewAction";
import "../../index.css";

const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const ids: GuidedStepId[] = ["contact", "route", "inventory", "estimate", "allocation", "price", "delivery"];
function Fixture() {
  const contact = useQuery({ queryKey: ["/api/admin/quotes/contact-fixture"], queryFn: async () =>
    (await fetch("/api/admin/quotes/contact-fixture")).json() });
  if (!contact.data) return null;
  if (new URLSearchParams(location.search).has("entry")) return <NuevaReviewAction quoteId="contact-fixture" lang={lang} />;
  return <main className="p-4">
  <GuidedReviewSteps lang={lang} resetKey="contact-fixture" steps={ids.map(id => ({ id, complete: false }))}>
    {id => id === "contact" ? <ReviewContactPropagation quoteId="contact-fixture"
      contact={contact.data}
      lang={lang} editable /> : <CommercialActionGuidance lang={lang} blockers={[{
        message: lang === "es" ? "Revisa el cliente." : "Review the customer.", step: "contact", fieldId: "review-name-contact-fixture",
      }]} />}
  </GuidedReviewSteps>
</main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture /></QueryClientProvider>);
