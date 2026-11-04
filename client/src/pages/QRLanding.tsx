import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { ArrowUpRight, Globe2, Mail, MessageCircle, Phone } from "lucide-react";
import { SEO } from "@/components/SEO";
import { PLATFORM_PHONE, PLATFORM_PHONE_HREF } from "@shared/platformContact";
import "./QRLanding.css";

const copy = {
  es: {
    description: "Cotiza tu mudanza o habla con el equipo de U-Storage Go.",
    languageLabel: "Cambiar idioma a inglés",
    eyebrow: "MUDANZAS CON UN EQUIPO REAL",
    heading: "Tu mudanza empieza aquí.",
    support: "Cotiza tu mudanza o habla con nuestro equipo.",
    quote: "Cotiza ahora",
    phone: "Llámanos",
    whatsapp: "Escríbenos por WhatsApp",
    email: "Envíanos un correo",
    caption: "Tu equipo está listo para ayudarte.",
    vehicleAlt: "Camioneta de U-Storage Go, blanca, morada y naranja",
  },
  en: {
    description: "Get a moving quote or talk with the U-Storage Go team.",
    languageLabel: "Switch language to Spanish",
    eyebrow: "MOVING WITH A REAL TEAM",
    heading: "Your move starts here.",
    support: "Get a moving quote or talk with our team.",
    quote: "Get a quote",
    phone: "Call us",
    whatsapp: "Message us on WhatsApp",
    email: "Send us an email",
    caption: "Your team is ready to help.",
    vehicleAlt: "White, purple, and orange U-Storage Go van",
  },
};

export default function QRLanding() {
  const { i18n } = useTranslation();
  const isSpanish = i18n.language.toLowerCase().startsWith("es");
  const text = isSpanish ? copy.es : copy.en;
  const whatsappHref = "https://wa.me/525544855947";
  const emailHref = "mailto:hola@u-storage.com.mx";

  const toggleLanguage = () => {
    void i18n.changeLanguage(isSpanish ? "en" : "es");
  };

  return (
    <main
      lang={isSpanish ? "es" : "en"}
      data-testid="qr-landing"
      className="qr-page"
    >
      <SEO title={text.heading} description={text.description} />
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
          <p className="qr-eyebrow"><span aria-hidden="true" />{text.eyebrow}</p>
          <h1 id="qr-heading">{text.heading}</h1>
          <p className="qr-support">{text.support}</p>
          <Link
            href="/quote"
            data-testid="qr-quote"
            className="qr-quote qr-focus"
          >
            <span>{text.quote}</span>
            <ArrowUpRight aria-hidden="true" />
          </Link>

          <nav className="qr-contacts" aria-label={isSpanish ? "Otras formas de contacto" : "Other ways to contact us"}>
            <a
              href={PLATFORM_PHONE_HREF}
              data-testid="qr-phone"
              className="qr-contact qr-focus"
            >
              <Phone aria-hidden="true" />
              <span className="qr-contact-copy">
                <span>{text.phone}</span>
                <strong>{PLATFORM_PHONE}</strong>
              </span>
              <ArrowUpRight className="qr-contact-arrow" aria-hidden="true" />
            </a>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="qr-whatsapp"
              className="qr-contact qr-focus"
            >
              <MessageCircle aria-hidden="true" />
              <span className="qr-contact-copy">
                <span>{text.whatsapp}</span>
                <strong>+52 55 4485 5947</strong>
              </span>
              <ArrowUpRight className="qr-contact-arrow" aria-hidden="true" />
            </a>
            <a
              href={emailHref}
              data-testid="qr-email"
              className="qr-contact qr-focus"
            >
              <Mail aria-hidden="true" />
              <span className="qr-contact-copy">
                <span>{text.email}</span>
                <strong>hola@u-storage.com.mx</strong>
              </span>
              <ArrowUpRight className="qr-contact-arrow" aria-hidden="true" />
            </a>
          </nav>
        </div>

        <div className="qr-visual">
          <div className="qr-visual-wash" aria-hidden="true" />
          <div className="qr-visual-mark" aria-hidden="true">GO</div>
          <div className="qr-truck-wrap">
            <img
              src="/brand/qr-truck-cartoon.webp"
              alt={text.vehicleAlt}
              width={1600}
              height={1121}
              fetchPriority="high"
              className="qr-truck"
            />
          </div>
          <p className="qr-caption"><span aria-hidden="true" />{text.caption}</p>
        </div>
      </section>
    </main>
  );
}
