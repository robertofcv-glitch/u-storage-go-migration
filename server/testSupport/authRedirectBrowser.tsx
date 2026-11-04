import React from "react";
import { createRoot } from "react-dom/client";
import { Switch, Route, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import ManagedSignIn from "../../client/src/pages/ManagedSignIn";
import { PostSignInRedirect } from "../../client/src/components/PostSignInRedirect";
import "../../client/src/index.css";
const i18n = createInstance();
await i18n.init({ lng: new URLSearchParams(window.location.search).get("lang") === "en" ? "en" : "es",
  resources: { es: { translation: {} }, en: { translation: {} } } });
const client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) => {
  const response = await fetch(String(queryKey[0]));
  if (!response.ok) throw new Error("Synthetic status unavailable");
  return response.json();
} } } });
function App() {
  const [location] = useLocation();
  return <Switch>
    <Route path="/sign-in/*?"><ManagedSignIn /></Route>
    <Route path="/sign-up/*?"><ManagedSignIn signup /></Route>
    <Route path="/auth/continue" component={PostSignInRedirect} />
    <Route><div data-testid="destination">{location}</div></Route>
  </Switch>;
}
createRoot(document.getElementById("root")!).render(
  <I18nextProvider i18n={i18n}><QueryClientProvider client={client}><App /></QueryClientProvider></I18nextProvider>,
);
