// Observe only structured budget responses; never log or retain request payloads.
export function installQuoteLimitObserver() {
  const original = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await original(...args);
    if (response.status === 429 || response.status === 413 || response.status === 503) {
      void response.clone().json().then(data => {
        if (typeof data.code === "string" && (data.code.startsWith("QUOTE_BUDGET_") || data.code === "FILE_TOO_LARGE"))
          window.dispatchEvent(new CustomEvent("quote-limit", { detail: { code: data.code, retryAt: data.retryAt } }));
      }).catch(() => {});
    }
    return response;
  };
}
