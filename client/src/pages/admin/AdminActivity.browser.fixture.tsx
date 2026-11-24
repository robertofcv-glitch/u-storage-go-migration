import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider, initReactI18next } from "react-i18next";
import i18next from "i18next";
import AdminActivity from "./AdminActivity";
import "@/index.css";

const language = i18next.createInstance();
await language.use(initReactI18next).init({ lng: "es", resources: { es: { translation: {} } }, interpolation: { escapeValue: false } });
const client = new QueryClient({ defaultOptions: { queries: {
  retry: false, queryFn: async ({ queryKey }) => {
    const response = await fetch(String(queryKey[0]));
    if (!response.ok) throw new Error("Fixture request failed");
    return response.json();
  },
} } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><I18nextProvider i18n={language}><AdminActivity /></I18nextProvider></QueryClientProvider>,
);
