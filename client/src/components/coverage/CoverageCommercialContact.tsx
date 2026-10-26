/** The existing public contact channel, only shown for a confirmed geographic denial. */
export function CoverageCommercialContact({ isSpanish }: { isSpanish: boolean }) {
  return <p className="mt-2 text-sm font-medium">
    {isSpanish ? "¿Tu dirección queda fuera? Contacta al equipo Comercial para revisar alternativas: " : "Address outside the area? Contact our Commercial team to discuss alternatives: "}
    <a className="inline-flex min-h-11 items-center underline underline-offset-2" href="tel:8009660000">
      {isSpanish ? "Llamar al 800 966 0000" : "Call 800 966 0000"}
    </a>
  </p>;
}
