import { quoteRecoveryMessage } from "@shared/quoteLimitRecovery";

export type EstimateFailure = {
  kind: "protection" | "allowance" | "access" | "route" | "input" | "unavailable";
  retryAt?: string;
  reference?: string;
  addressReview?: boolean;
  safety?: boolean;
  selectionRequired?: boolean;
};

/** HTTP status establishes access/allowance boundaries; authored codes identify
 * routing failures, not arbitrary server messages or upstream HTTP statuses. */
export function estimateFailure(status: number, data: any, headers: Headers, now = Date.now()): EstimateFailure {
  const code = typeof data?.code === "string" ? data.code : "";
  const safety = ["QUOTE_BUDGET_SAFETY", "QUOTE_BUDGET_BUSY"].includes(code);
  const kind = status === 401 || status === 403 ? "access"
    : safety ? "unavailable"
    : status === 429 ? "allowance"
    : status === 503 && code === "QUOTE_BUDGET_UNAVAILABLE" ? "protection"
    : ["INVALID_ADDRESS", "NO_ROUTE", "NOT_CONFIGURED", "ROUTES_NOT_ENABLED",
      "KEY_RESTRICTED", "BILLING_DISABLED", "REQUEST_DENIED", "RATE_LIMITED",
      "INVALID_RESPONSE", "TIMEOUT", "PROVIDER_UNAVAILABLE", "ESTIMATE_ADDRESS_SELECTION_REQUIRED"].includes(code) ? "route"
    : status === 413 ? "input" : "unavailable";
  // Retry-After is authoritative when present; accept delta-seconds and HTTP
  // dates. A valid body timestamp is the fallback, never invent a retry time.
  const raw = headers.get("Retry-After")?.trim();
  const headerAt = raw && /^\d+$/.test(raw) ? now + Number(raw) * 1000
    : raw ? Date.parse(raw) : NaN;
  const bodyAt = typeof data?.retryAt === "string" ? Date.parse(data.retryAt) : NaN;
  const at = Number.isFinite(headerAt) ? headerAt : bodyAt;
  const reference = headers.get("X-Request-ID") || data?.supportReference;
  return {
    kind, safety, selectionRequired: code === "ESTIMATE_ADDRESS_SELECTION_REQUIRED",
    addressReview: kind === "route" && ["INVALID_ADDRESS", "NO_ROUTE", "ESTIMATE_ADDRESS_SELECTION_REQUIRED"].includes(code),
    retryAt: Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? new Date(at).toISOString() : undefined,
    reference: typeof reference === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference) ? reference : undefined,
  };
}

export function estimateFailureMessage(failure: EstimateFailure, es: boolean, internal = false) {
  if (failure.kind === "allowance" || failure.kind === "protection" || failure.kind === "input" || failure.safety)
    return quoteRecoveryMessage(failure.safety ? "safety" : failure.kind === "allowance" ? "capacity"
      : failure.kind === "input" ? "input" : "unavailable", es, internal);
  const messages = {
    protection: [
      "Estimate protection is temporarily unavailable. Please try again later; you do not need to change your addresses.",
      "La protección de estimaciones no está disponible temporalmente. Intenta más tarde; no necesitas cambiar las direcciones.",
    ],
    allowance: [
      "A temporary estimate allowance was reached. Try again after the indicated time, or contact our team if no time is shown.",
      "Se alcanzó una cuota temporal de estimaciones. Intenta después de la hora indicada o contacta al equipo si no se muestra una hora.",
    ],
    access: [
      "We couldn't verify access to this quote. Check that you are signed in to the correct account, or contact our team.",
      "No pudimos verificar el acceso a esta cotización. Revisa que hayas iniciado sesión en la cuenta correcta o contacta al equipo.",
    ],
    route: [
      "We couldn't verify driving distance and time. Review the selected addresses if no route was found, or try again later. We won't use a default distance.",
      "No pudimos verificar la distancia y el tiempo de manejo. Revisa las direcciones seleccionadas si no se encontró una ruta o intenta más tarde. No usaremos una distancia estimada.",
    ],
    input: [
      "This inventory exceeds the automatic estimate request size. Contact our team for help.",
      "Este inventario supera el tamaño permitido para la estimación automática. Contacta al equipo para recibir ayuda.",
    ],
    unavailable: [
      "The estimate couldn't be completed. Please try again or contact our team; you do not need to change your addresses.",
      "No pudimos completar la estimación. Intenta de nuevo o contacta al equipo; no necesitas cambiar las direcciones.",
    ],
  };
  const message = failure.selectionRequired
    ? es ? "Vuelve a Detalles y selecciona ambas direcciones de Google o sucursales oficiales."
      : "Return to Details and select both Google addresses or official branches."
    : failure.kind === "route" && !failure.addressReview
    ? es ? "El servicio de rutas no está disponible temporalmente. Intenta más tarde; no usaremos una distancia estimada."
      : "Driving routes are temporarily unavailable. Try again later; we won't use a default distance."
    : messages[failure.kind][es ? 1 : 0];
  return message + (es
    ? " Tu inventario y los datos ingresados se conservan."
    : " Your inventory and entered details are preserved.");
}

export function verifiedEstimate(data: any): boolean {
  const nonnegative = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (data?.distanceSource !== "google_maps" || !nonnegative(data.distanceKm) ||
      !nonnegative(data.durationMinutes) || typeof data.trafficDepartureTime !== "string" ||
      !Number.isFinite(Date.parse(data.trafficDepartureTime)) || typeof data.trafficTimeZone !== "string" ||
      !nonnegative(data.estimatedCost?.low) || !nonnegative(data.estimatedCost?.high) ||
      data.estimatedCost.high < data.estimatedCost.low || typeof data.estimatedCost.currency !== "string" ||
      !data.truckRecommendation || typeof data.truckRecommendation !== "object") return false;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: data.trafficTimeZone,
      weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(data.trafficDepartureTime));
    const get = (type: string) => parts.find(part => part.type === type)?.value;
    return !["Sat", "Sun"].includes(get("weekday") || "") &&
      get("hour") === "08" && get("minute") === "00" && get("second") === "00";
  } catch { return false; }
}
