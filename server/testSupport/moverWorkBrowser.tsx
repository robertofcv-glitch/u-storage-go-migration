import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import { MoverWorkBoard } from "../../client/src/components/mover/MoverWorkBoard";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") || "en");
(window as any).__setMoverWorkLanguage = (language: string) => i18n.changeLanguage(language);

function Fixture() {
  const [companyId, setCompanyId] = useState("company-a");
  const queryClient = useQueryClient();
  return <main className="mx-auto max-w-[1440px] space-y-4 p-4 sm:p-6">
    <div className="flex gap-2">
      <button type="button" data-testid="switch-company" onClick={() => setCompanyId("company-b")}>Switch company</button>
      <button type="button" data-testid="refetch-work" onClick={() => void queryClient.invalidateQueries({ queryKey: ["mover-work", companyId] })}>Refetch work</button>
    </div>
    <MoverWorkBoard mode="admin" companyId={companyId} scope="synthetic-admin-scope"/>
  </main>;
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><Fixture/></QueryClientProvider>);
