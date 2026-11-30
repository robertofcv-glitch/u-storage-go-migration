import { correctionSetupMessages, type CorrectionSetupCode } from "@shared/scheduledCorrectionReadiness";
import { logEvent } from "../privateLogging";
import { QuoteLifecycleError } from "./quoteLifecycle";

export function correctionSetupFailure(code: CorrectionSetupCode, phase: "startup" | "preview" | "execute", error?: unknown): never {
  logEvent("quote.correction_setup", { reason: code, stage: phase, result: "blocked", error }, "warn");
  throw new QuoteLifecycleError(`${correctionSetupMessages[code]} No se modificó ningún registro.`, 503,
    { setupRequired: true, code });
}
