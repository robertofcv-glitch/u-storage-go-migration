// Synthetic provider, real identity hook, route guard and explicit recovery.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { AdminRoute } from "../../client/src/components/ProtectedRoute";
import { useCurrentIdentity } from "../../client/src/hooks/useAuth";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage(new URLSearchParams(location.search).get("locale") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Page() {
  const [path] = useLocation();
  const read = useQuery({ queryKey: ["permitted-page", path], queryFn: async () => {
    const response = await fetch(path.endsWith("/quotes") ? "/api/admin/quotes" : "/api/admin/overview");
    if (!response.ok) throw new Error("Denied");
    return response.text();
  } });
  return <div><h1>Authorized page: {path}</h1><p>{read.data}</p></div>;
}
function App() {
  const identity = useCurrentIdentity();
  return <><button onClick={() => void identity.refetch()}>Refresh identity</button>
    <AdminRoute><Page /></AdminRoute></>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><App /></QueryClientProvider>);
