export function useTranslation() {
  return { i18n: { language: new URLSearchParams(location.search).get("lang") || "en" } };
}
