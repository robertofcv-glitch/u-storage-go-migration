import { z } from "zod";
import { moveDatePreferencesSchema } from "./moveDatePreferences";
import { positiveStorageMeasurement } from "./existingStorageAssessment";

export const quoteContactEmailSchema = z.string().trim().max(254).email().transform(value => value.toLowerCase());
export const quoteAccessRequestSchema = z.object({
  reference: z.string().trim().min(1).max(100),
  email: quoteContactEmailSchema,
});

export const quoteAccessCopy = {
  es: {
    denied: "No pudimos abrir la cotización. Verifica el folio y usa el correo de contacto verificado. Si necesitas corregirlo, solicita una revisión a soporte.",
    unavailable: "El acceso no está disponible por ahora. Intenta de nuevo.",
    invalid: "Revisa los datos de contacto, las fechas, el inventario y tu decisión de almacenamiento antes de enviar.",
    code: "Si el correo puede usarse para verificar el acceso, recibirás un código. Revisa también spam.",
    codeError: "No pudimos verificar el código. Puede ser incorrecto, haber vencido o ya haberse usado. Solicita otro e intenta de nuevo.",
    throttled: "Demasiados intentos. Espera unos minutos antes de intentar de nuevo.",
  },
  en: {
    denied: "We couldn't open the quote. Check the reference and use the verified contact email. If it needs correction, request a support review.",
    unavailable: "Access is temporarily unavailable. Please try again.",
    invalid: "Review contact details, dates, inventory and your storage decision before submitting.",
    code: "If this email can be used to verify access, you'll receive a code. Check spam too.",
    codeError: "We couldn't verify the code. It may be incorrect, expired or already used. Request another and try again.",
    throttled: "Too many attempts. Wait a few minutes before trying again.",
  },
};

/** Do not surface provider messages or distinguish expired from reused codes. */
export function quoteVerificationErrorCopy(error: unknown, language: "es" | "en"): string {
  const codes = (error as { errors?: Array<{ code?: string }> })?.errors?.map(item => item.code || "") || [];
  const copy = quoteAccessCopy[language];
  return codes.some(code => /rate|too_many/.test(code)) ? copy.throttled : copy.codeError;
}

export const inventoryEstimateCopy = {
  es: "Agrega artículos al inventario para calcular la precotización.",
  en: "Add items to the inventory to calculate the preliminary quote.",
};

export function validSubmissionInventory(inventory: unknown): boolean {
  return Array.isArray(inventory) && inventory.length > 0 &&
    inventory.every(item => item && Number.isSafeInteger(item.quantity) && item.quantity > 0);
}

/** Validate persisted state, not browser claims about wizard completion. */
export function validQuoteSubmission(quote: {
  fromAddress: string; toAddress: string; homeSize: string; contactEmail?: string | null;
  moveAvailabilityStart?: string | null; moveAvailabilityEnd?: string | null;
  preferredMoveDates: string[]; blockedMoveDates: string[];
  storageMoveType?: string | null; storageContractStatus?: string | null;
  storageRentalIntent?: string | null;
  storageExistingAreaM2?: unknown; storageExistingHeightM?: unknown;
}, inventory: Array<{ quantity: number | null }>, requireEmail: boolean) {
  return [quote.fromAddress, quote.toAddress].every(value => value.trim().length >= 5 && value !== "Pending")
    && Boolean(quote.homeSize && quote.homeSize !== "Pending")
    && (!requireEmail || quoteContactEmailSchema.safeParse(quote.contactEmail).success)
    && moveDatePreferencesSchema.safeParse({
      availabilityStart: quote.moveAvailabilityStart,
      availabilityEnd: quote.moveAvailabilityEnd,
      preferredDates: quote.preferredMoveDates,
      blockedDates: quote.blockedMoveDates,
    }).success
    && validSubmissionInventory(inventory)
    && (quote.storageMoveType !== "into_storage" || ["existing", "needs_unit"].includes(quote.storageContractStatus || ""))
    && (quote.storageMoveType !== "out_of_storage" || quote.storageContractStatus === "existing")
    && (quote.storageMoveType !== "into_storage" || quote.storageContractStatus !== "existing"
      || (positiveStorageMeasurement(quote.storageExistingAreaM2) !== null
        && positiveStorageMeasurement(quote.storageExistingHeightM) !== null))
    && (quote.storageContractStatus !== "needs_unit" || ["reserve", "no_reservation"].includes(quote.storageRentalIntent || ""));
}
