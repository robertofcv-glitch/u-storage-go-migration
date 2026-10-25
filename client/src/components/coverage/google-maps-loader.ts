let mapsLoad: Promise<any> | null = null;
declare global { interface Window { google?: any; } }

export function resetGoogleMapsLoader() {
  mapsLoad = null;
}

export function loadGoogleMaps(): Promise<any> {
  if (window.google?.maps) return Promise.resolve(window.google);
  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!key) return Promise.reject(new Error("missing_key"));
  if (!mapsLoad) {
    mapsLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places&v=weekly`;
      script.async = true;
      script.onload = () => window.google?.maps ? resolve(window.google) : reject(new Error("maps_unavailable"));
      script.onerror = () => { mapsLoad = null; reject(new Error("maps_unavailable")); };
      document.head.appendChild(script);
    });
  }
  return mapsLoad;
}
