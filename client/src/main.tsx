import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./lib/i18n"; // Import i18n configuration
import { capturePlatformInvitation } from "./lib/platformInvitationContext";
import { installQuoteLimitObserver } from "./lib/quoteLimitFetch";

installQuoteLimitObserver();
capturePlatformInvitation();
createRoot(document.getElementById("root")!).render(<App />);
