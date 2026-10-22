import { useTranslation } from "react-i18next";
import { ArrowUpRight, Globe2, Phone } from "lucide-react";
import { SEO } from "@/components/SEO";
import { PLATFORM_PHONE, PLATFORM_PHONE_HREF } from "@shared/platformContact";
import "./QRLanding.css";

const copy = {
  es: {
    title: "Próximamente",
    description: "Pronto también llevaremos tus cosas a nuestras bodegas.",
    languageLabel: "Cambiar idioma a inglés",
    badge: "PRÓXIMAMENTE",
    heading: "Pronto también llevaremos tus cosas a nuestras bodegas",
    phoneQuestion: "¿Tienes dudas? Llámanos",
    caption: "En camino a tu bodega",
    vehicleAlt: "Camioneta U-Storage Go blanca, morada y naranja en camino a tu bodega",
  },
  en: {
    title: "Coming soon",
    description: "Soon, we’ll bring your belongings to our storage facilities, too.",
    languageLabel: "Switch language to Spanish",
    badge: "COMING SOON",
    heading: "Soon, we’ll bring your belongings to our storage facilities, too",
    phoneQuestion: "Questions? Give us a call",
    caption: "On the way to your storage",
    vehicleAlt: "White, purple and orange U-Storage Go van on the way to your storage",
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
      className="qr-page"
    >
      <SEO title={text.title} description={text.description} />
      <header className="qr-header">
        <img
          src="/brand/v1/logos/official-reverse.svg"
          alt="U-Storage Go"
          className="qr-logo"
        />
        <button
          type="button"
          onClick={toggleLanguage}
          className="qr-language qr-focus"
          aria-label={text.languageLabel}
        >
          <Globe2 aria-hidden="true" />
          <span>{isSpanish ? "EN" : "ES"}</span>
        </button>
      </header>

      <section className="qr-hero" aria-labelledby="qr-heading">
        <div className="qr-copy">
          <p className="qr-badge">
            <span aria-hidden="true" />
            {text.badge}
          </p>
          <h1 id="qr-heading">{text.heading}</h1>
          <a
            href={PLATFORM_PHONE_HREF}
            data-testid="qr-phone"
            className="qr-phone qr-focus"
          >
            <span className="qr-phone-icon">
              <Phone aria-hidden="true" />
            </span>
            <span className="qr-phone-copy">
              <span>{text.phoneQuestion}</span>
              <strong>{PLATFORM_PHONE}</strong>
            </span>
            <ArrowUpRight className="qr-phone-arrow" aria-hidden="true" />
          </a>
        </div>

        <div className="qr-visual">
          <div className="qr-orbit qr-orbit-one" aria-hidden="true" />
          <div className="qr-orbit qr-orbit-two" aria-hidden="true" />
          <div className="qr-road" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <img
            src="/brand/qr-truck-cartoon.webp"
            alt={text.vehicleAlt}
            width={1600}
            height={1121}
            fetchPriority="high"
            className="qr-truck"
          />
          <p className="qr-caption">
            <span aria-hidden="true" />
            {text.caption}
          </p>
        </div>
      </section>
    </main>
  );
}
