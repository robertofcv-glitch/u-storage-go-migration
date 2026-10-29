import { Link } from "wouter";
import { QuotePreviousReferences } from "./QuotePreviousReferences";
import { SubmittedStorage } from "./SubmittedStorage";

type QuoteSubmissionConfirmationProps = {
  reference: string;
  isSpanish: boolean;
  onRestart?: () => void;
};

export function QuoteSubmissionConfirmation({
  reference,
  isSpanish,
  onRestart,
}: QuoteSubmissionConfirmationProps) {
  const accessHref = `/quote-access?reference=${encodeURIComponent(reference)}`;

  return (
    <main className="min-h-[100dvh] bg-[#FBF9F6] px-4 py-8 font-sans text-[#24152E] sm:px-6 sm:py-12">
      <div className="mx-auto flex w-full max-w-5xl flex-col">
        <Link
          href="/"
          aria-label={isSpanish ? "Ir al inicio de U-Storage Go" : "Go to U-Storage Go home"}
          className="inline-flex w-fit items-center gap-2 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4E2069]"
        >
          <img
            src="/logo.png"
            alt="U-Storage Go"
            className="h-8 w-auto object-contain sm:h-9"
          />
        </Link>

        <SubmittedStorage key={reference} reference={reference} isSpanish={isSpanish} />
        <section
          aria-labelledby="quote-confirmation-title"
          className="relative mt-10 grid overflow-hidden rounded-[28px] border border-[#D9D0DF] bg-[#FFFDFB] shadow-[0_22px_70px_rgba(78,32,105,0.09)] sm:mt-14 md:grid-cols-[1.08fr_0.92fr]"
        >
          <div className="relative px-6 py-8 sm:px-10 sm:py-11 lg:px-14 lg:py-14">
            <div
              aria-hidden="true"
              className="absolute -right-16 -top-16 h-48 w-48 rounded-full border border-[#F4EFF7] sm:h-64 sm:w-64"
            />
            <div className="relative">
              <div className="mb-7 flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EAF3ED] text-[#1E6B50]"
                >
                  <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </span>
                <p className="m-0 text-xs font-bold uppercase tracking-[0.17em] text-[#1E6B50]">
                  {isSpanish ? "Solicitud recibida" : "Request received"}
                </p>
              </div>

              <h1
                id="quote-confirmation-title"
                className="max-w-xl text-[clamp(2.1rem,5vw,3.5rem)] font-semibold leading-[1.06] tracking-[-0.045em] text-[#24152E]"
              >
                {isSpanish ? "Tu cotización está en camino." : "Your quote is on its way."}
              </h1>
              <p className="mt-5 max-w-xl text-[15px] leading-7 text-[#6D6075] sm:text-base">
                {isSpanish
                  ? "La solicitud se envió correctamente. Puedes salir de esta página; no necesitas crear una cuenta ahora."
                  : "Your request was submitted successfully. You can leave this page; there’s no need to create an account now."}
              </p>

              {onRestart && <button type="button" data-testid="button-another-quote" onClick={onRestart}
                className="mt-5 min-h-12 w-full rounded-xl bg-[#4E2069] px-5 py-3 text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                {isSpanish ? "Solicitar otra cotización" : "Create another quote"}
              </button>}
              <div className="mt-8 rounded-2xl border border-dashed border-[#CBBBD3] bg-[#F8F4FA] px-5 py-4 sm:px-6">
                <p data-testid="quote-reference-access" className="m-0 text-[11px] font-bold uppercase tracking-[0.16em] text-[#6D6075]">
                  {isSpanish ? "Tu número de referencia" : "Your reference number"}
                </p>
                <p className="mb-0 mt-2 break-all font-mono text-xl font-semibold tracking-[0.04em] text-[#4E2069] sm:text-2xl">
                  {reference}
                </p>
                <p className="mb-0 mt-2 text-xs leading-5 text-[#6D6075]">
                  {isSpanish
                    ? "Guárdalo para consultar tu cotización más adelante."
                    : "Keep it handy to return to your quote later."}
                </p>
              </div>
            </div>
          </div>

          <aside className="flex flex-col justify-between border-t border-[#E8E0EB] bg-[#F4EFF7] px-6 py-8 sm:px-10 sm:py-11 md:border-l md:border-t-0 lg:px-12 lg:py-14">
            <div>
              <p className="m-0 text-xs font-bold uppercase tracking-[0.17em] text-[#4E2069]">
                {isSpanish ? "Cuando quieras volver" : "When you’re ready to return"}
              </p>
              <h2 className="mb-0 mt-3 text-2xl font-semibold leading-tight tracking-[-0.03em] text-[#24152E]">
                {isSpanish ? "Tu referencia y tu correo te dan acceso." : "Your reference and email get you back in."}
              </h2>

              <ol className="mt-7 space-y-5">
                <li className="flex gap-4">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#4E2069] text-xs font-bold text-[#FBF9F6]">1</span>
                  <p className="m-0 pt-0.5 text-sm leading-6 text-[#51445A]">
                    {isSpanish
                      ? "Abre esta página de acceso con tu número de referencia y el correo de contacto que usaste al enviar la solicitud."
                      : "Open the access page with your reference number and the contact email you used when submitting."}
                  </p>
                </li>
                <li className="flex gap-4">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#4E2069] text-xs font-bold text-[#FBF9F6]">2</span>
                  <p className="m-0 pt-0.5 text-sm leading-6 text-[#51445A]">
                    {isSpanish
                      ? "Al solicitar un código, se crea o reutiliza una cuenta persistente mínima en Clerk. Verifica tu correo con el código antes de consultar tu cotización."
                      : "Requesting a code creates or reuses a minimal persistent Clerk account. Verify your email with the code before viewing your quote."}
                  </p>
                </li>
              </ol>

              <p className="mb-0 mt-5 border-l-2 border-[#FF6C00] pl-4 text-sm leading-6 text-[#51445A]">
                {isSpanish
                  ? "No necesitas contraseña ni completar un perfil. Google es opcional, cuando esté habilitado en la página de acceso."
                  : "No password or profile is required. Google is optional when enabled on the access page."}
              </p>
            </div>

            <div className="mt-8">
              <a
                href={accessHref}
                target={window.top !== window.self ? "_blank" : undefined}
                rel="noopener noreferrer"
                className="group inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-[#FF6C00] bg-[#FF6C00] px-5 py-3 text-center text-sm font-bold leading-5 text-[#24152E] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[#F46100] focus-visible:outline focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#4E2069]"
              >
                <span>
                  {isSpanish
                    ? "Consultar mi cotización con un código"
                    : "Check my quote with a code"}
                </span>
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5">
                  <path d="M3.75 10h12.5m0 0-5-5m5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
              <p className="mb-0 mt-4 text-center text-xs leading-5 text-[#6D6075]">
                {isSpanish
                  ? "El código confirma que tienes acceso al correo de contacto."
                  : "The code confirms you can access the contact email."}
              </p>
            </div>
          </aside>
        </section>

        <div className="mt-5"><QuotePreviousReferences isSpanish={isSpanish} exclude={reference} /></div>
        <section
          aria-labelledby="contact-recovery-title"
          className="mt-5 grid gap-4 rounded-2xl border border-[#E4DCE7] bg-[#F8F5F1] px-5 py-5 sm:grid-cols-[auto_1fr] sm:items-start sm:px-7 sm:py-6"
        >
          <span aria-hidden="true" className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[#EDE6F0] text-[#4E2069]">
            <svg viewBox="0 0 24 24" fill="none" className="h-[18px] w-[18px]" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5m0-8h.01" />
            </svg>
          </span>
          <div>
            <h2 id="contact-recovery-title" className="m-0 text-sm font-bold text-[#382744]">
              {isSpanish ? "¿El correo de contacto quedó mal?" : "Was the contact email entered incorrectly?"}
            </h2>
            <p className="mb-0 mt-1.5 text-sm leading-6 text-[#6D6075]">
              {isSpanish
                ? "Después de enviar la solicitud, tendrás que contactar a soporte para que revise el caso. El número de referencia por sí solo no demuestra que tienes derecho a acceder a la cotización."
                : "After submission, contact support so they can review the situation. The reference number alone does not prove that you’re entitled to access the quote."}
            </p>
          </div>
        </section>

        <div className="mt-7 flex justify-center pb-2">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-sm px-3 py-2 text-sm font-semibold text-[#4E2069] underline decoration-[#BCA9C8] underline-offset-4 transition-colors hover:text-[#FF6C00] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4E2069]"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4">
              <path d="m12.5 4.5-5.5 5.5 5.5 5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {isSpanish ? "Volver al inicio" : "Back to home"}
          </Link>
        </div>
      </div>
    </main>
  );
}
