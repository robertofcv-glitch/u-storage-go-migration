import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { ServiceAllocation } from "./ServiceAllocation";
import { PersonnelCapabilities } from "./PersonnelCapabilities";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

export function Fixture() {
  const companyId = new URLSearchParams(window.location.search).get("company");
  return <QueryClientProvider client={client}>
    <main className="mx-auto max-w-4xl p-4">
      <ServiceAllocation assignmentId="assignment-1" companyId={companyId || "company-1"} admin={!companyId} lang="en" />
      {companyId && <PersonnelCapabilities personId="crew-1" companyId={companyId} lang="en" />}
    </main>
  </QueryClientProvider>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
