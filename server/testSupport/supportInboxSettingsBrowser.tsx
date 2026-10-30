import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { MailboxSettings } from "../../client/src/components/admin/email-inbox/MailboxSettings";
import type { MailboxStatus } from "@shared/emailInbox";

await i18n.use(initReactI18next).init({
  lng: new URLSearchParams(location.search).get("lang") || "en",
  resources: { en: { translation: {} }, es: { translation: {} } },
});
const status: MailboxStatus = {
  approvedAddress: "hola-go@u-storagelogistics.com", senderName: "U-Storage Go",
  from: "hola-go@u-storagelogistics.com", replyTo: "hola-go@u-storagelogistics.com",
  configured: false, connectionId: null, environment: "development", shared: false, storeReady: false,
  readReady: false, sendReady: false, identityVerified: false, readEnabled: false, sendEnabled: false,
  cutoff: null, labelId: null, lastSyncedAt: null, syncError: null, retryAt: null,
  generation: null, transactionalPolicy: "pause", controlledRecipient: null,
  roundTripVerified: false, generalReleaseApproved: false, reason: "production_only_paused", ownerCanConfigure: true,
};
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MailboxSettings status={status} onClose={() => {}} onSuccess={() => {}} onError={() => {}}
      generalReleaseConfirmed={false} onGeneralRelease={() => {}} />
  </QueryClientProvider>,
);
