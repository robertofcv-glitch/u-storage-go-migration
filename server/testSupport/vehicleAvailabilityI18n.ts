export function useTranslation() {
  return { i18n: { language: "en" }, t: (key: string) => key };
}
