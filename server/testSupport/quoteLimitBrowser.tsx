import React from "react";
import { createRoot } from "react-dom/client";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { useLocation } from "wouter";
import { QuoteLimitRecovery } from "../../client/src/components/quote/QuoteLimitRecovery";
import { installQuoteLimitObserver } from "../../client/src/lib/quoteLimitFetch";

await i18n.use(initReactI18next).init({ lng: new URLSearchParams(location.search).get("language") || "es",
  resources: { en: { translation: {} }, es: { translation: {} } }, interpolation: { escapeValue: false } });
installQuoteLimitObserver();
function Fixture() {
  const [, navigate] = useLocation();
  return <><input aria-label="Inventory" defaultValue="Chair" />
    <button onClick={() => { void fetch("/api/quotes/test-budget"); }}>Request</button>
    <button onClick={() => navigate("/admin/dashboard")}>Admin</button>
    <button onClick={() => navigate("/quote")}>Public</button>
    <QuoteLimitRecovery /></>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
