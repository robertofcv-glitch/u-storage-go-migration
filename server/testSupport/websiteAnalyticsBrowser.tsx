// Isolated browser entry only; never imported by the application.
import React, { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import App from "../../client/src/App";
import { queryClient } from "../../client/src/lib/queryClient";
import { usePageTracking } from "../../client/src/hooks/usePageTracking";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";
await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es");
function TrackingFixture() {
  usePageTracking("es");
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n+1)}>Rerender {n}</button>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}>
  {new URLSearchParams(location.search).has("tracking-fixture") ? <StrictMode><TrackingFixture /></StrictMode> : <App />}
</QueryClientProvider>);
