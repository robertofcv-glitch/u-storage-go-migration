// Test-only entry: the real application, with the external Clerk provider
// substituted by the full-route test. Application identity and guards are real.
import React from "react";
import { createRoot } from "react-dom/client";
import App from "../../client/src/App";
import i18n from "../../client/src/lib/i18n";
import "../../client/src/index.css";

await i18n.changeLanguage("es");
createRoot(document.getElementById("root")!).render(<App />);
