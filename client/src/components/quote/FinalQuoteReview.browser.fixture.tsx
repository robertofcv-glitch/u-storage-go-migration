import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { FinalQuoteReview } from "@/components/quote/FinalQuoteReview";
import { QuoteSourcingPanel } from "@/components/quote/QuoteSourcingPanel";
import { AppointmentSummary } from "@/components/quote/AppointmentSummary";
import { intervalLabel } from "@shared/quoteDateDisplay";
import { resolveLocalTime, localInput } from "@shared/cityTime";
import { useState } from "react";
import { MoveDatePreferences } from "./MoveDatePreferences";
import type { GuidedStepId } from "./GuidedReviewSteps";
import { ReviewCallSummary } from "./ReviewCallSummary";
import type { ReviewInventorySource } from "@shared/reviewInventorySummary";
import "@/index.css";
import { CommercialActionSlotProvider, CommercialActionSlotMount } from "./CommercialActionSlot";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function InventorySummaryReview({ lang }: { lang: "es" | "en" }) {
  const queryKey = ["/api/admin/quotes/review-draft-fixture"];
  const quote = useQuery<ReviewInventorySource>({ queryKey,
    queryFn: async () => (await fetch(queryKey[0])).json() });
  return <>
    <button onClick={() => client.invalidateQueries({ queryKey })}>Refresh saved quote</button>
    <FinalQuoteReview quoteId="review-draft-fixture" lang={lang} canPrepare
      guidedStep="inventory" inventoryContext={quote.data} />
  </>;
}

export function FinalQuoteReviewBrowserFixture() {
  const lang = new URLSearchParams(window.location.search).get("lang") === "es" ? "es" : "en";
  const params = new URLSearchParams(window.location.search);
  const requestedStep = params.get("guidedStep");
  const guidedSteps: GuidedStepId[] = ["contact", "route", "inventory", "estimate", "allocation", "price", "delivery"];
  const guidedStep = guidedSteps.includes(requestedStep as GuidedStepId)
    ? requestedStep as GuidedStepId
    : params.has("guidedContract") ? "price" : undefined;
  const snapshot = { agreedServiceStart: "2030-07-16T06:30:00.000Z", serviceTimezone: "America/Tijuana",
    appointmentContext: { pickup: { city: "Tijuana", timezone: "America/Tijuana" },
      destination: { city: "Cancún", timezone: "America/Cancun" }, deliveryAppointment: null } };
  const [local, setLocal] = useState(localInput(snapshot.agreedServiceStart, snapshot.serviceTimezone));
  const [day, setDay] = useState("2030-07-15");
  const [end, setEnd] = useState("2030-07-16");
  const [serialized, setSerialized] = useState("");
  const [calendarAddress, setCalendarAddress] = useState("Calle Primera 100, Tijuana, Baja California, México");
  const [calendarPlaceId, setCalendarPlaceId] = useState("");
  return <QueryClientProvider client={client}><CommercialActionSlotProvider>
    <CommercialActionSlotMount />
    <main className="mx-auto max-w-5xl p-4">
      {params.has("refreshReview") && <button onClick={() => {
        void client.invalidateQueries({ queryKey: ["/api/admin/quotes/review-draft-fixture/final-review"] });
        void client.invalidateQueries({ queryKey: ["/api/scheduling/cities"] });
      }}>Refresh review settings</button>}
      {guidedStep && <ReviewCallSummary quoteId="review-draft-fixture" lang={lang} editable={!params.has("readOnly")} />}
      {params.has("inventorySummary") ? <InventorySummaryReview lang={lang} /> : <FinalQuoteReview quoteId="review-draft-fixture" lang={lang} canPrepare={!params.has("readOnly")}
        {...(guidedStep ? {
          guidedStep,
          routeContext: {
            fromAddress: params.get("fromAddress"),
            toAddress: params.get("toAddress"),
          },
        } : {})} />}
      {params.has("multipleSections") && (["route", "inventory", "price"] as const).map(step =>
        <FinalQuoteReview key={step} quoteId="review-draft-fixture" lang={lang}
          canPrepare={!params.has("readOnly")} guidedStep={step} />)}
      {new URLSearchParams(window.location.search).has("sourcingContract") && <QuoteSourcingPanel quoteId="review-draft-fixture" lang={lang} />}
      {new URLSearchParams(window.location.search).has("timezoneContract") && <section>
        {["customer", "admin"].map(role => <div data-testid={`${role}-appointment`} key={role}><AppointmentSummary snapshot={snapshot} lang={lang} /></div>)}
        <div data-testid="partner-interval">{intervalLabel(snapshot.agreedServiceStart, "2030-07-17T12:30:00.000Z", snapshot.serviceTimezone, lang)}</div>
        <input aria-label="Contractual pickup edit" type="datetime-local" value={local} onChange={e => setLocal(e.target.value)} />
        <input aria-label="Requested calendar day" type="date" value={day} onChange={e => setDay(e.target.value)} />
        <button onClick={() => setSerialized(JSON.stringify({ instant: resolveLocalTime(local, snapshot.serviceTimezone).toISOString(), day }))}>Serialize appointment</button>
        <output data-testid="serialized-appointment">{serialized}</output>
        <input aria-label="Calendar pickup address" value={calendarAddress} onChange={e => setCalendarAddress(e.target.value)} />
        <input aria-label="Calendar pickup place ID" value={calendarPlaceId} onChange={e => setCalendarPlaceId(e.target.value)} />
        <MoveDatePreferences originAddress={calendarAddress} originPlaceId={calendarPlaceId} availabilityStart={day} availabilityEnd={end} preferredDates={[]} blockedDates={[]} onAvailabilityStartChange={setDay} onAvailabilityEndChange={setEnd} onPreferredDatesChange={() => {}} onBlockedDatesChange={() => {}} isSpanish={lang === "es"} primaryColor="#4e2069" />
      </section>}
    </main>
  </CommercialActionSlotProvider></QueryClientProvider>;
}

createRoot(document.getElementById("root")!).render(<FinalQuoteReviewBrowserFixture />);

export default FinalQuoteReviewBrowserFixture;
