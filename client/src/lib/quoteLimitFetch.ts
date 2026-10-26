// Observe only structured budget responses; never log or retain request payloads.
export function installQuoteLimitObserver() {
  const original = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const surface = window.location.pathname;
    const response = await original(...args);
    // The inventory wizard owns estimate recovery, including non-budget errors.
    // Do not cover it with the generic AI/manual-inventory notice.
    const input = args[0];
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const startedOnPublicSurface = !/^\/(?:admin|mover|partner|dashboard)(?:\/|$)/.test(surface);
    if (startedOnPublicSurface && url.origin === window.location.origin && url.pathname !== "/api/quotes/calculate-estimate" &&
        (response.status === 429 || response.status === 413 || response.status === 503)) {
      void response.clone().json().then(data => {
        if (window.location.pathname !== surface) return;
        if (typeof data.code === "string" && (data.code.startsWith("QUOTE_BUDGET_") || data.code === "FILE_TOO_LARGE"))
          window.dispatchEvent(new CustomEvent("quote-limit", { detail: { code: data.code, retryAt: data.retryAt, reference: data.supportReference } }));
      }).catch(() => {});
    }
    return response;
  };
}
