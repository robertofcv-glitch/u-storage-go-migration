import { quoteBrowserSession as sessionStorage } from "./quoteBrowserSession";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function safeReturnPath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//")) return "/dashboard";
  try {
    const parsed = new URL(path, window.location.origin);
    return parsed.origin === window.location.origin
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/dashboard";
  } catch {
    return "/dashboard";
  }
}

export function beginManagedSignup(data: Record<string, unknown>, returnPath: string): boolean {
  const { password: _, ...safeDraft } = data;
  sessionStorage.setItem("launch_quote_draft", JSON.stringify(safeDraft));
  sessionStorage.setItem("launch_return_to", safeReturnPath(returnPath));
  const signupUrl = `${basePath}/sign-up`;
  // Embedded visitors must authenticate on the top-level same-origin page.
  if (window.top !== window.self) {
    const popup = window.open(signupUrl, "_blank");
    if (!popup) return false;
    popup.opener = null;
    return true;
  }
  window.location.assign(signupUrl);
  return true;
}
export function takeManagedQuoteDraft(expectedReturnPath: string) {
  const raw = sessionStorage.getItem("launch_quote_draft");
  const returnTo = sessionStorage.getItem("launch_return_to");
  if (!raw || !returnTo || safeReturnPath(returnTo) !== safeReturnPath(expectedReturnPath)) return null;
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
}

export function clearManagedQuoteDraft() {
  sessionStorage.removeItem("launch_quote_draft");
  sessionStorage.removeItem("launch_return_to");
}
