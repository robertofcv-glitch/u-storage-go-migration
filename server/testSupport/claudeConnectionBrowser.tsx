// Synthetic browser entry only; never mounted by application routes.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "../../client/src/lib/i18n";
import AdminClaudeConnections from "../../client/src/pages/admin/AdminClaudeConnections";
import "../../client/src/index.css";
await i18n.changeLanguage("es");
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><AdminClaudeConnections /></QueryClientProvider>,
);
