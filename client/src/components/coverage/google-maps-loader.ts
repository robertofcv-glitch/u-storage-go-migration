let mapsLoad: Promise<any> | null = null;
let ownedScript: HTMLScriptElement | null = null;
let authorizationFailed = false;
let failPending: ((code: string) => void) | null = null;
const failureListeners = new Set<(error: Error) => void>();
let loadAttempt = 0;
declare global { interface Window { google?: any; gm_authFailure?: () => void; } }

// Authorization may fail after script.onload and even after a Map is constructed.
let authHandlerInstalled = false;
function watchAuthorization() {
  if (authHandlerInstalled) return;
  authHandlerInstalled = true;
  const previous = window.gm_authFailure;
  window.gm_authFailure = () => {
    authorizationFailed = true;
    failPending?.("maps_authorization");
    mapsLoad = null;
    ownedScript?.remove();
    const error = new Error("maps_authorization");
    failureListeners.forEach(listener => listener(error));
    previous?.();
  };
}

export function onGoogleMapsFailure(listener: (error: Error) => void) {
  failureListeners.add(listener);
  return () => { failureListeners.delete(listener); };
}

export function googleMapsErrorMessage(error: unknown, spanish: boolean, admin = false): string {
  const code = error instanceof Error ? error.message : "";
  if (code === "missing_key") return spanish
    ? admin ? "Falta VITE_GOOGLE_MAPS_API_KEY. Configura una clave independiente restringida al navegador en Secrets y reinicia la vista previa. No uses la clave del servidor."
      : "El mapa requiere configuración del sitio. Contacta al equipo; esto no indica que tu dirección esté fuera de cobertura."
    : admin ? "VITE_GOOGLE_MAPS_API_KEY is missing. Add a separate browser-restricted key in Secrets and restart preview. Do not use the server key."
      : "The map needs site configuration. Contact the team; this does not mean your address is outside coverage.";
  if (code === "maps_authorization") return spanish
    ? admin ? "Google no autorizó el mapa. El propietario debe revisar Maps JavaScript API, los referentes HTTP permitidos, la facturación y las cuotas en Google Cloud. Después, reintenta."
      : "Google no autorizó el mapa. Reintenta o contacta al equipo. Tu dirección no se ha clasificado fuera de cobertura."
    : admin ? "Google did not authorize the map. The owner must check Maps JavaScript API, allowed HTTP referrers, billing and quotas in Google Cloud, then retry."
      : "Google did not authorize the map. Retry or contact the team. Your address has not been classified as outside coverage.";
  return spanish
    ? "No se pudo cargar Google Maps. Revisa la conexión o los bloqueadores del navegador y reintenta. Si persiste, contacta al equipo para revisar la configuración de Google."
    : "Google Maps could not load. Check your connection or browser blockers and retry. If it persists, contact the team to check Google configuration.";
}

export function resetGoogleMapsLoader() {
  // Do not orphan a shared in-flight initialization or reload a healthy library.
  if (authorizationFailed) {
    ownedScript?.remove();
    ownedScript = null;
    delete window.google;
    authorizationFailed = false;
    mapsLoad = null;
  }
}

export function loadGoogleMaps(): Promise<any> {
  watchAuthorization();
  if (authorizationFailed) return Promise.reject(new Error("maps_authorization"));
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  if (!key) return Promise.reject(new Error("missing_key"));
  if (!mapsLoad) {
    mapsLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      ownedScript = script;
      // A distinct callback URL prevents retries joining a timed-out script's
      // still-pending network request. Removing a script does not cancel it.
      const callbackName = `__coverageMapsReady${++loadAttempt}`;
      let finished = false;
      const finish = (code?: string) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        script.onload = script.onerror = null;
        // A removed script may still execute later. Its callback must be inert.
        (window as any)[callbackName] = () => {};
        failPending = null;
        if (code) {
          script.remove();
          mapsLoad = null;
          reject(new Error(code));
        } else resolve(window.google);
      };
      const timeout = window.setTimeout(() => finish("maps_timeout"), 20_000);
      failPending = finish;
      (window as any)[callbackName] = () => finish(window.google?.maps?.Map ? undefined : "maps_unavailable");
      // Search uses our server Places proxy, not the browser Places library.
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&callback=${callbackName}`;
      script.async = true;
      script.onload = () => finish(window.google?.maps?.Map ? undefined : "maps_unavailable");
      script.onerror = () => finish("maps_unavailable");
      document.head.appendChild(script);
    });
  }
  return mapsLoad;
}
