import { installPrivateConsole, logEvent } from "./privateLogging";

// Loaded before database/auth/provider modules, including their startup logs.
installPrivateConsole();

// Node's default fatal-error output includes the unsanitized error message and
// stack. Preserve fail-fast behavior without allowing that fallback disclosure.
process.on("uncaughtException", error => {
  logEvent("server.start_failed", { error }, "error");
  process.exit(1);
});
process.on("unhandledRejection", error => {
  logEvent("server.start_failed", { error }, "error");
  process.exit(1);
});
