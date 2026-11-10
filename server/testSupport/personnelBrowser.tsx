import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import MoverDrivers from "../../client/src/pages/mover/MoverDrivers";
import OperationalJobs from "../../client/src/pages/mover/OperationalJobs";
import { Route, Switch } from "wouter";
import MoverDocuments from "../../client/src/pages/mover/MoverDocuments";
import { PartnerOperationsAgenda } from "../../client/src/components/mover/PartnerOperationsAgenda";
import { AdminDispatchConsole } from "../../client/src/components/dispatch/AdminDispatchConsole";
import { PersonnelCompanyFixture } from "./personnelBrowserContext";
import "../../client/src/index.css";
const params = new URLSearchParams(location.search);
const i18n = i18next.createInstance();
void i18n.init({ lng: params.get("lang") || "es", resources: { es: { translation: {} }, en: { translation: {} } }, initImmediate: false });
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18n}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <PersonnelCompanyFixture><div className="p-4">{params.get("mode") === "operative" ? <Switch><Route path="/mover/dashboard/my-jobs/:id"><OperationalJobs /></Route><Route><OperationalJobs /></Route></Switch> : params.get("mode") === "agenda" ? <PartnerOperationsAgenda /> : params.get("mode") === "docs" ? <MoverDocuments /> :
    params.get("mode") === "dispatch" ? <AdminDispatchConsole quoteId="quote" quote={{ workflowStatus: "dispatch_planning", priceClientResponse: "accepted" }} lang={params.get("lang") === "en" ? "en" : "es"} /> : <MoverDrivers />}</div></PersonnelCompanyFixture>
</QueryClientProvider></I18nextProvider>);
