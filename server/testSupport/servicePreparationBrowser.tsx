import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { ServicePreparationControls } from "../../client/src/components/admin/ServicePreparationControls";
import { PLATFORM_CAPABILITIES as C } from "@shared/platformAdmin";
import "../../client/src/index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
function Fixture() {
  const query = useQuery({ queryKey: ["/api/admin/services/synthetic"], queryFn: async () => (await fetch("/api/admin/services/synthetic")).json() });
  const qc = useQueryClient();
  const params = new URLSearchParams(location.search);
  const role = params.get("role") || "both";
  const lang = params.get("lang") === "es" ? "es" : "en";
  const permissions = role === "finance" ? ["module:payments", "module:quotes"] : role === "cx" ? [C.SERVICE_CX_PREPARE] :
    role === "ops" ? [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE] :
      [C.SERVICE_OPERATIONS_PREPARE, C.SERVICE_OPERATIONS_EXECUTE, C.SERVICE_CX_PREPARE];
  if (!query.data) return null;
  return <main className="mx-auto max-w-6xl p-4"><ServicePreparationControls
    {...query.data} serviceId="synthetic" permissions={permissions} lang={lang}
    onRefresh={() => qc.refetchQueries({ queryKey: ["/api/admin/services/synthetic"], exact: true }, { throwOnError: true })}
    onChanged={() => { qc.invalidateQueries({ queryKey: ["/api/admin/services/synthetic"] }); }} /></main>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><Fixture /></QueryClientProvider>);
