import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { Router } from "wouter";
import i18n from "@/lib/i18n";
import MoverTeam from "@/pages/mover/MoverTeam";

const language = new URLSearchParams(window.location.search).get("language") || "en";
void i18n.changeLanguage(language);
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <Router><MoverTeam /></Router>
      </I18nextProvider>
    </QueryClientProvider>
  </StrictMode>,
);
