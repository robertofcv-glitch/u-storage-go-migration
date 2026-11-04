// Isolated browser entry; never imported by the application.
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import App from "../../client/src/App";
import { queryClient } from "../../client/src/lib/queryClient";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";
await i18n.changeLanguage(new URLSearchParams(location.search).get("lang") === "en" ? "en" : "es");
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);
