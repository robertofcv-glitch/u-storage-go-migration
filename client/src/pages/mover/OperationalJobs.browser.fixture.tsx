import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { Router, Route, Switch } from "wouter";
import i18n from "@/lib/i18n";
import OperationalJobs from "@/pages/mover/OperationalJobs";
import OperationalProfile from "@/pages/mover/OperationalProfile";

const language = new URLSearchParams(window.location.search).get("language") || "en";
void i18n.changeLanguage(language);
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <Router>
          <Switch>
            <Route path="/mover/dashboard/my-jobs/:id" component={OperationalJobs} />
            <Route path="/mover/dashboard/my-jobs" component={OperationalJobs} />
            <Route path="/mover/dashboard/my-profile" component={OperationalProfile} />
            <Route><OperationalJobs /></Route>
          </Switch>
        </Router>
      </I18nextProvider>
    </QueryClientProvider>
  </StrictMode>,
);
