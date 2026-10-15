// Disposable browser harness only. Never mounted by production routing.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { Route } from "wouter";
import { TokuPayments } from "../../client/src/components/admin/TokuPayments";
import TokuCheckout from "../../client/src/pages/TokuCheckout";
import { Toaster } from "../../client/src/components/ui/toaster";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";
const lang = new URLSearchParams(location.search).get("lang") === "es" ? "es" : "en";
void i18n.changeLanguage(lang);
const client = new QueryClient({defaultOptions:{queries:{retry:false,queryFn:async({queryKey})=>{
  const r=await fetch(String(queryKey[0])); if(!r.ok)throw new Error("Synthetic API failure"); return r.json();
}}}});
createRoot(document.getElementById("root")!).render(<ClerkProvider><QueryClientProvider client={client}>
  {location.pathname.startsWith("/pay/toku/") ? <Route path="/pay/toku/:token" component={TokuCheckout}/> :
    <main className="mx-auto max-w-7xl p-4"><TokuPayments lang={lang}/></main>}
  <Toaster/>
</QueryClientProvider></ClerkProvider>);
