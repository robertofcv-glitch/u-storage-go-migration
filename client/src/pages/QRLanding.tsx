import { useTranslation } from "react-i18next";
import { ArrowUpRight, Globe2, Phone } from "lucide-react";
import { SEO } from "@/components/SEO";
import { PLATFORM_PHONE, PLATFORM_PHONE_HREF } from "@shared/platformContact";

const copy = {
  es: {
    title: "Próximamente",
    description:
      "U-Storage Go se está preparando para su lanzamiento. Muy pronto podrás volver a visitarnos.",
    languageLabel: "Cambiar idioma a inglés",
    eyebrow: "U-STORAGE GO · MUY PRONTO",
    heading: "Próximamente",
    intro:
      "Estamos preparando todo para el lanzamiento de U-Storage Go. Gracias por visitarnos; vuelve pronto para conocer más.",
    note: "Estamos trabajando para tener todo listo.",
    contactLabel: "¿Necesitas ayuda ahora?",
    contactCopy: "Nuestro equipo está disponible por teléfono.",
    phoneLabel: "Llámanos al",
    footer: "U-Storage Go",
  },
  en: {
    title: "Coming soon",
    description:
      "U-Storage Go is getting ready to launch. Please visit us again soon.",
    languageLabel: "Cambiar idioma a español",
    eyebrow: "U-STORAGE GO · COMING SOON",
    heading: "Coming soon",
    intro:
      "We’re getting everything ready for the U-Storage Go launch. Thanks for stopping by; come back soon to learn more.",
    note: "We’re working to get everything ready.",
    contactLabel: "Need help right now?",
    contactCopy: "Our team is available by phone.",
    phoneLabel: "Call us at",
    footer: "U-Storage Go",
  },
};

export default function QRLanding() {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language.toLowerCase().startsWith("es");
  const text = isSpanish ? copy.es : copy.en;

  const toggleLanguage = () => {
    void i18n.changeLanguage(isSpanish ? "en" : "es");
  };

  return (
    <main
      lang={isSpanish ? "es" : "en"}
      data-testid="qr-landing"
      className="qr-page min-h-[100dvh] overflow-hidden bg-[#FBF9F6] px-5 text-[#24152E] sm:px-8"
      style={{ fontFamily: "Montserrat, sans-serif" }}
    >
      <SEO title={text.title} description={text.description} />
      <style>{`
        @keyframes qr-rise {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes qr-drift {
          0%, 100% { transform: translateY(0) rotate(-2deg); }
          50% { transform: translateY(-7px) rotate(0deg); }
        }
        .qr-rise { animation: qr-rise .65s cubic-bezier(.2,.75,.25,1) both; }
        .qr-rise-delay { animation: qr-rise .65s .12s cubic-bezier(.2,.75,.25,1) both; }
        .qr-drift { animation: qr-drift 5s ease-in-out infinite; }
        .qr-focus:focus-visible { outline: 3px solid #FF6C00; outline-offset: 4px; }
        @media (prefers-reduced-motion: reduce) {
          .qr-page *, .qr-page *::before, .qr-page *::after {
            animation-duration: .01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: .01ms !important;
            scroll-behavior: auto !important;
          }
        }
      `}</style>

      <header className="qr-rise mx-auto flex w-full max-w-6xl items-center justify-between py-5 sm:py-7">
        <img
          src="/brand/v1/logos/official-color.svg"
          alt="U-Storage Go"
          className="h-auto w-[min(190px,62%)] sm:w-[230px]"
        />
        <button
          type="button"
          onClick={toggleLanguage}
          className="qr-focus inline-flex min-h-12 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-[#4E2069] transition-colors hover:bg-[#F4EFF7]"
          aria-label={text.languageLabel}
        >
          <Globe2 className="h-[18px] w-[18px]" aria-hidden="true" />
          <span>{isSpanish ? "EN" : "ES"}</span>
        </button>
      </header>

      <section className="qr-rise-delay mx-auto grid w-full max-w-6xl overflow-hidden rounded-2xl border border-[#D9D0DF] bg-white shadow-[0_24px_80px_rgba(78,32,105,.09)] md:min-h-[510px] md:grid-cols-[1.05fr_.95fr]">
        <div className="flex min-w-0 flex-col justify-center px-6 py-10 sm:px-10 sm:py-14 lg:px-16">
          <p className="mb-7 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[.18em] text-[#6D6075]">
            <span className="h-[2px] w-7 bg-[#FF6C00]" aria-hidden="true" />
            {text.eyebrow}
          </p>
          <h1 className="max-w-xl text-[clamp(1.9rem,8.2vw,5rem)] font-semibold leading-[.98] tracking-[-.065em] text-[#4E2069] md:text-[clamp(2rem,4.5vw,3.75rem)]">
            {text.heading}
            <span className="text-[#FF6C00]">.</span>
          </h1>
          <p className="mt-6 max-w-[35rem] text-[15px] leading-7 text-[#6D6075] sm:text-[17px] sm:leading-8">
            {text.intro}
          </p>
          <div className="mt-8 flex items-center gap-3 text-sm font-semibold text-[#4E2069]">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F4EFF7]" aria-hidden="true">
              <span className="h-2 w-2 rounded-full bg-[#FF6C00]" />
            </span>
            <span>{text.note}</span>
          </div>

          <div className="mt-9 border-t border-[#D9D0DF] pt-6">
            <p className="text-sm font-semibold text-[#24152E]">{text.contactLabel}</p>
            <p className="mt-1 text-sm leading-6 text-[#6D6075]">{text.contactCopy}</p>
            <a
              href={PLATFORM_PHONE_HREF}
              data-testid="qr-phone"
              className="qr-focus mt-3 inline-flex min-h-12 items-center gap-2 rounded-lg text-[15px] font-semibold text-[#4E2069] transition-colors hover:text-[#FF6C00]"
            >
              <Phone className="h-[17px] w-[17px]" aria-hidden="true" />
              <span>{text.phoneLabel} {PLATFORM_PHONE}</span>
              <ArrowUpRight className="ml-0.5 h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="relative flex min-h-[250px] items-center justify-center overflow-hidden bg-[#4E2069] px-8 py-10 sm:min-h-[330px] md:min-h-full">
          <div className="absolute -right-20 -top-28 h-72 w-72 rounded-full border border-white/15" aria-hidden="true" />
          <div className="absolute -bottom-36 -left-24 h-80 w-80 rounded-full border border-white/15" aria-hidden="true" />
          <div className="absolute right-[12%] top-[16%] h-3 w-3 rounded-full bg-[#FF6C00]" aria-hidden="true" />
          <div className="absolute bottom-[18%] left-[15%] h-2 w-2 rounded-full bg-[#FF6C00]" aria-hidden="true" />
          <div className="qr-drift relative w-full max-w-[330px]" aria-hidden="true">
            <div className="absolute -inset-5 rotate-[-7deg] rounded-[26px] border border-white/20" />
            <div className="relative overflow-hidden rounded-2xl bg-[#FBF9F6] p-5 shadow-[0_24px_50px_rgba(36,21,46,.25)] sm:p-7">
              <div className="flex items-center justify-between">
                <div className="h-2 w-16 rounded-full bg-[#D9D0DF]" />
                <div className="h-2 w-2 rounded-full bg-[#FF6C00]" />
              </div>
              <div className="relative mt-6 flex h-[148px] items-end overflow-hidden rounded-xl bg-[#F4EFF7] sm:h-[168px]">
                <div className="absolute -right-4 -top-9 h-28 w-28 rounded-full bg-[#D9D0DF]/70" />
                <div className="absolute bottom-0 left-0 h-16 w-full bg-[#EAE3ED]" />
                <div className="absolute bottom-0 left-[13%] h-[78px] w-[30%] rounded-t-sm border-2 border-[#4E2069] bg-[#FBF9F6]">
                  <div className="absolute inset-x-0 top-0 h-3 bg-[#FF6C00]" />
                  <div className="absolute bottom-0 left-1/2 h-8 w-[2px] -translate-x-1/2 bg-[#D9D0DF]" />
                </div>
                <div className="absolute bottom-0 right-[13%] h-[102px] w-[34%] rounded-t-sm border-2 border-[#4E2069] bg-[#FBF9F6]">
                  <div className="absolute inset-x-0 top-0 h-3 bg-[#FF6C00]" />
                  <div className="absolute bottom-0 left-1/2 h-10 w-[2px] -translate-x-1/2 bg-[#D9D0DF]" />
                </div>
                <div className="absolute bottom-0 left-0 h-2 w-full bg-[#FF6C00]" />
              </div>
              <div className="mt-5 flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-[#FF6C00]" />
                <div className="flex-1 space-y-2">
                  <div className="h-2 w-2/3 rounded-full bg-[#D9D0DF]" />
                  <div className="h-2 w-1/2 rounded-full bg-[#EAE3ED]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="mx-auto flex w-full max-w-6xl items-center justify-between py-6 text-xs text-[#6D6075]">
        <span>{text.footer}</span>
        <span>© {new Date().getFullYear()} U-Storage Go</span>
      </footer>
    </main>
  );
}
