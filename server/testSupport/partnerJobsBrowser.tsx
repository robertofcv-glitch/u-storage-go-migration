import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PartnerJobsWorkspace } from "../../client/src/components/mover/PartnerJobsWorkspace";
import { PartnerServiceReports } from "../../client/src/components/admin/PartnerServiceReports";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

function Fixture() {
  const [admin, setAdmin] = useState(false);
  const params = new URLSearchParams(window.location.search);
  const lang = params.get("lang") === "es" ? "es" : "en";
  useEffect(() => { void i18n.changeLanguage(lang); }, [lang]);
  return <main className="mx-auto max-w-6xl space-y-5 p-4">
    <button type="button" onClick={() => setAdmin(value => !value)}>{admin ? "Partner workspace" : "Admin workspace"}</button>
    {admin ? <PartnerServiceReports serviceId="fixture-job" lang={lang} /> : <PartnerJobsWorkspace serviceId={params.has("list") ? undefined : "fixture-job"} />}
  </main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
})}><Fixture /></QueryClientProvider>);
