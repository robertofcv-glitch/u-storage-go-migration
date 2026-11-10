import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { Router, Route, Switch } from "wouter";
import i18n from "@/lib/i18n";
import MoverProfile from "./MoverProfile";
import MoverTeam from "./MoverTeam";
import MoverFleet from "./MoverFleet";
import MoverDrivers from "./MoverDrivers";
import MoverCalendar from "./MoverCalendar";
import MoverOverview from "./MoverOverview";
import "@/index.css";

void i18n.changeLanguage(new URLSearchParams(window.location.search).get("language") || "en");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={client}>
  <I18nextProvider i18n={i18n}><Router><Switch>
    <Route path="/mover/dashboard" component={MoverOverview} />
    <Route path="/mover/dashboard/profile" component={MoverProfile} />
    <Route path="/mover/dashboard/fleet" component={MoverFleet} />
    <Route path="/mover/dashboard/drivers"><MoverDrivers /></Route>
    <Route path="/mover/dashboard/calendar"><MoverCalendar /></Route>
    <Route component={MoverTeam} />
  </Switch></Router></I18nextProvider>
</QueryClientProvider></StrictMode>);
