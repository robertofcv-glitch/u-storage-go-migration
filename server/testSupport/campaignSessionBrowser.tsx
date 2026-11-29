import React from "react";
import { createRoot } from "react-dom/client";
import { Link } from "wouter";
import { PublicArrivalCapture } from "../../client/src/components/PublicArrivalCapture";
import { usePageTracking } from "../../client/src/hooks/usePageTracking";
import { getQuoteAttribution } from "../../client/src/lib/attribution";
Object.assign(window, { campaignEvidenceForTest: () => getQuoteAttribution()?.campaignEvidence });
function Fixture() {
  usePageTracking();
  return <><PublicArrivalCapture /><h1>Campaign fixture</h1>
    <Link href="/quote">Quote</Link><Link href="/about?utm_source=internal&utm_campaign=not-arrival">Browse</Link>
    <a href="tel:8009660000">Phone</a><a href="mailto:fixture@example.test">Email</a>
    <a href="https://wa.me/528009660000">WhatsApp</a></>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
