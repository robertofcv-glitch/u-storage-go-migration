import { useEffect, useState } from "react";
import { useSignIn } from "@clerk/react/legacy";
import { useClerk } from "@clerk/react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { quoteAccessCopy, quoteAccessRequestSchema, quoteVerificationErrorCopy } from "@shared/quoteSubmission";
import { SUPPORT_MAILBOX } from "@shared/emailInbox";

const pendingKey = "quote_access_pending";
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
function pendingAccess() {
  try { return JSON.parse(sessionStorage.getItem(pendingKey) || "{}"); } catch { return {}; }
}
function errorCode(error: unknown): string {
  return (error as { errors?: Array<{ code?: string }> })?.errors?.[0]?.code || "";
}

export default function QuoteAccess() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const copy = quoteAccessCopy[es ? "es" : "en"];
  const { signIn, isLoaded: signInLoaded } = useSignIn();
  const { setActive, signOut } = useClerk();
  const { isAuthenticated, clerkSignedIn } = useAuth();
  const [, navigate] = useLocation();
  const [reference, setReference] = useState(() => new URLSearchParams(location.search).get("reference") || pendingAccess().reference || "");
  const [email, setEmail] = useState(() => pendingAccess().email || "");
  const [mode, setMode] = useState<"signin" | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [justVerified, setJustVerified] = useState(false);
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000));

  function saveRequest() {
    const result = quoteAccessRequestSchema.safeParse({ reference, email });
    if (!result.success) {
      setMessage(es ? "Escribe el folio y un correo válido." : "Enter the reference and a valid email.");
      return null;
    }
    sessionStorage.setItem(pendingKey, JSON.stringify(result.data));
    return result.data;
  }
  async function openQuote() {
    const input = saveRequest();
    if (!input || busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/quote-access/claim", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", "Accept-Language": es ? "es" : "en" },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (!response.ok) { setMessage(data.message || copy.denied); return; }
      sessionStorage.removeItem(pendingKey);
      navigate(`/dashboard/quotes/${encodeURIComponent(data.quoteId)}?workspace=${encodeURIComponent(data.workspace || "personal")}`);
    } catch { setMessage(copy.unavailable); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!justVerified || !isAuthenticated) return;
    setJustVerified(false);
    void openQuote();
  }, [justVerified, isAuthenticated]);

  async function sendCode() {
    const input = saveRequest();
    if (!input || !signIn || busy || seconds) return;
    setBusy(true); setMessage("");
    try {
      // Never look up a quote before verification. Unknown references therefore
      // have exactly the same authentication flow as real references.
      const response = await fetch("/api/quote-access/prepare", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", "Accept-Language": es ? "es" : "en" },
        body: JSON.stringify(input),
      });
      if (!response.ok) {
        setMessage(response.status === 429 ? copy.throttled : copy.unavailable);
        setRetryAt(Date.now() + 60_000); setNow(Date.now());
        return;
      }
      const attempt = await signIn.create({ identifier: input.email });
      const factor = attempt.supportedFirstFactors?.find(factor => factor.strategy === "email_code");
      if (!factor || factor.strategy !== "email_code") throw new Error("EMAIL_CODE_NOT_CONFIGURED");
      await signIn.prepareFirstFactor({ strategy: "email_code", emailAddressId: factor.emailAddressId });
      setMode("signin");
      setRetryAt(Date.now() + 60_000); setNow(Date.now());
      setMessage(copy.code);
    } catch (error) {
      setMessage(errorCode(error).includes("rate") || errorCode(error).includes("too_many") ? copy.throttled : copy.unavailable);
      setRetryAt(Date.now() + 60_000); setNow(Date.now());
    } finally { setBusy(false); }
  }
  async function verifyCode() {
    if (!mode || !signIn || busy) return;
    setBusy(true); setMessage("");
    try {
      const result = await signIn.attemptFirstFactor({ strategy: "email_code", code });
      if (result.status !== "complete" || !result.createdSessionId) {
        // Do not redirect into password/profile setup or weaken staff MFA.
        setMessage(es
          ? "La verificación requiere un paso adicional. Usa el acceso seguro existente o solicita ayuda a soporte."
          : "Verification requires an additional step. Use the existing secure sign-in or contact support.");
        return;
      }
      await setActive({ session: result.createdSessionId });
      setCode(""); setJustVerified(true);
    } catch (error) {
      setMessage(quoteVerificationErrorCopy(error, es ? "es" : "en"));
    } finally { setBusy(false); }
  }
  async function google() {
    if (!saveRequest() || !signIn || busy) return;
    setBusy(true); setMessage("");
    try {
      await signIn.authenticateWithRedirect({
        strategy: "oauth_google",
        redirectUrl: `${basePath}/quote-access/sso-callback`,
        redirectUrlComplete: `${basePath}/quote-access`,
      });
    } catch { setMessage(copy.unavailable); setBusy(false); }
  }
  return (
    <main className="min-h-screen bg-[#FBF9F6] px-5 py-10 text-[#24152E]">
      <div className="mx-auto max-w-lg space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/"><img src="/logo.png" alt="U-Storage Go" className="h-9" /></Link>
          <button className="text-sm underline" onClick={() => void i18n.changeLanguage(es ? "en" : "es")}>{es ? "English" : "Español"}</button>
        </div>
        <h1 className="text-3xl font-bold text-[#4E2069]">{es ? "Consulta tu cotización" : "Check your quote"}</h1>
        <p>{es ? "Usa el folio y el correo de contacto de tu cotización. Verificaremos tu correo antes de mostrar información privada." : "Use your quote reference and contact email. We'll verify your email before showing private information."}</p>
        <p className="text-sm text-slate-600">{es ? "Al solicitar un código, se crea o reutiliza una cuenta mínima y persistente en Clerk. El correo debe verificarse antes de acceder a la cotización. No necesitas contraseña ni completar un perfil. Google es opcional y debe usar el mismo correo de contacto." : "Requesting a code creates or reuses a minimal persistent Clerk account. Your email must be verified before quote access. No password or profile setup is needed. Google is optional and must use the same contact email."}</p>
        <section className="space-y-5 rounded-2xl border bg-white p-6 shadow-sm" aria-label={es ? "Acceso a cotización" : "Quote access"}>
          <div className="space-y-2"><label htmlFor="quote-reference">{es ? "Folio" : "Reference"}</label>
            <Input id="quote-reference" value={reference} maxLength={100} onChange={e => setReference(e.target.value)} disabled={busy || Boolean(mode)} autoComplete="off" /></div>
          <div className="space-y-2"><label htmlFor="quote-email">{es ? "Correo de contacto" : "Contact email"}</label>
            <Input id="quote-email" value={email} type="email" maxLength={254} onChange={e => setEmail(e.target.value)} disabled={busy || Boolean(mode)} autoComplete="email" /></div>
          {clerkSignedIn ? <>
            <Button className="w-full" disabled={busy || !isAuthenticated} onClick={() => void openQuote()}>{es ? "Abrir mi cotización" : "Open my quote"}</Button>
            <button className="text-sm underline" disabled={busy} onClick={() => {
              sessionStorage.setItem(pendingKey, JSON.stringify({ reference, email }));
              void signOut({ redirectUrl: `${basePath}/quote-access?reference=${encodeURIComponent(reference)}` });
            }}>{es ? "Usar otro correo (cerrar sesión)" : "Use another email (sign out)"}</button>
          </> : <>
            {mode && <div className="space-y-2"><label htmlFor="quote-code">{es ? "Código de verificación" : "Verification code"}</label>
              <Input id="quote-code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" />
              <Button className="w-full" disabled={busy || code.length !== 6} onClick={() => void verifyCode()}>{es ? "Verificar y consultar" : "Verify and view"}</Button>
            </div>}
            <Button className="w-full" variant={mode ? "outline" : "default"} disabled={busy || !signInLoaded || seconds > 0} onClick={() => void sendCode()}>
              {seconds ? `${es ? "Reenviar en" : "Resend in"} ${seconds}s` : mode ? (es ? "Reenviar código" : "Resend code") : (es ? "Enviar código a mi correo" : "Email me a code")}
            </Button>
            {mode && <button className="text-sm underline" disabled={busy} onClick={() => { setMode(null); setCode(""); setMessage(""); }}>{es ? "Corregir folio o correo" : "Correct reference or email"}</button>}
            <Button className="w-full" variant="outline" disabled={busy || !signInLoaded} onClick={() => void google()}>{es ? "Continuar con Google (opcional)" : "Continue with Google (optional)"}</Button>
            <div id="clerk-captcha" />
          </>}
          {message && <p role="status" aria-live="polite" className="text-sm text-[#4E2069]">{message}</p>}
        </section>
        <p className="text-sm text-slate-600">{es ? "¿El correo registrado es incorrecto o ya no tienes acceso? Contacta a soporte para una revisión. El folio por sí solo no permite cambiar el correo ni acceder a la cotización." : "Was the contact email wrong, or have you lost access to it? Contact support for a review. The reference alone cannot change the email or grant quote access."} <a className="underline" href={`mailto:${SUPPORT_MAILBOX}`}>{es ? "Contactar a soporte" : "Contact support"}</a></p>
        <Link className="underline text-[#4E2069]" href="/sign-in">{es ? "Acceso seguro existente" : "Existing secure sign-in"}</Link>
      </div>
    </main>
  );
}
