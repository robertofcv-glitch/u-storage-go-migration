/**
 * Presentation only. Never use these strings as input to persistence, selection,
 * pricing or fit calculations. Source strings are ungrouped decimal numbers.
 */
export function finiteQuantity(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function presentationNumberFormatter(
  locale: string = "es-MX",
  options: Intl.NumberFormatOptions = {},
) {
  const maximumFractionDigits = Math.min(2, options.maximumFractionDigits ?? 2);
  const formatter = new Intl.NumberFormat(locale === "es" ? "es-MX" : locale === "en" ? "en-US" : locale, {
    ...options,
    maximumFractionDigits,
    minimumFractionDigits: Math.min(maximumFractionDigits, options.minimumFractionDigits ?? 0),
  });
  return {
    format(value: unknown): string {
      const numeric = finiteQuantity(value);
      if (numeric === null) return "—";
      // Intl rounds the decimal representation (including 1.005), not a scaled
      // binary float. Avoid showing negative zero after rounding.
      return formatter.format(Math.abs(numeric) < 0.005 ? 0 : numeric);
    },
  };
}

export function formatQuantity(value: unknown, locale = "es-MX"): string {
  return presentationNumberFormatter(locale).format(value);
}

/** Amount only, for boundaries which already display a currency code/symbol. */
export function formatAmount(value: unknown, locale = "es-MX"): string {
  return presentationNumberFormatter(locale, { minimumFractionDigits: 2 }).format(value);
}
