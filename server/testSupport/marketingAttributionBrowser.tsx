import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { MarketingAttributionPanel } from "@/components/analytics/MarketingAttributionPanel";
import "@/index.css";

const i18n = createInstance();
void i18n.init({ lng: "en", fallbackLng: "en", resources: { en: { translation: {} } } });
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <main className="sales-workspace sales-workspace-page min-h-[100dvh] bg-[#f4f6ef] p-4 text-[#293d34]">
        <MarketingAttributionPanel />
      </main>
    </QueryClientProvider>
  </I18nextProvider>,
);
