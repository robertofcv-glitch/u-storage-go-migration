import type { AcquisitionTouch, QuoteAcquisition } from "@shared/quoteAttribution";

export function AcquisitionEvidence({ acquisition, available, es }: { acquisition?: QuoteAcquisition | null; available?: boolean; es: boolean }) {
  if (available === false) return <p className="text-xs text-muted-foreground">{es
    ? "Historial detallado de llegadas no disponible. Los campos de origen disponibles se muestran por separado; este historial no es necesario para guardar cotizaciones."
    : "Detailed arrival history is unavailable. Available origin fields are shown separately; this history is not required to save quotes."}</p>;
  if (!acquisition) return <p className="text-xs text-muted-foreground">{es
    ? "Historial de llegadas: No registrado. Los campos anteriores, si existen, son datos heredados sin historial verificado."
    : "Arrival history: Not recorded. Existing fields, if any, are legacy data without verified touch history."}</p>;
  return <>
    <OriginTouch touch={acquisition.first} title={es ? "Primera llegada" : "First arrival"} es={es} />
    {acquisition.latest ? <OriginTouch touch={acquisition.latest} title={es ? "Última referencia de adquisición" : "Latest acquisition referral"} es={es} />
      : <p className="text-sm">{es ? "Última referencia de adquisición: No registrada" : "Latest acquisition referral: Not recorded"}</p>}
    <p className="text-xs text-muted-foreground">{es
      ? "Evidencia proporcionada por el navegador; no verifica anuncios, palabras clave buscadas ni un escaneo físico. El término es una etiqueta suministrada."
      : "Browser-supplied evidence; does not verify ads, searched keywords or a physical scan. Term is a supplied tag."}</p>
  </>;
}

function OriginTouch({ touch, title, es }: { touch: AcquisitionTouch; title: string; es: boolean }) {
  const missing = es ? "No registrado" : "Not recorded";
  const basis = {
    tags: es ? "Etiquetas explícitas" : "Explicit tags",
    referral: es ? "Inferencia del referente" : "Referrer inference",
    qr_route: es ? "Ruta o etiqueta QR (no prueba de escaneo)" : "QR route or tag (not proof of scan)",
    direct_unknown: es ? "Directo / desconocido" : "Direct / unknown",
  };
  const fields = [
    [es ? "Fuente normalizada" : "Normalized source", touch.source === "direct_unknown" ? (es ? "Directo / desconocido" : "Direct / unknown") : touch.source],
    [es ? "Canal normalizado" : "Normalized channel", touch.channel],
    [es ? "Evidencia" : "Evidence", basis[touch.basis]],
    [es ? "Fecha de llegada" : "Arrival time", new Date(touch.capturedAt).toLocaleString(es ? "es-MX" : "en-US", { timeZone: "UTC" }) + " UTC"],
    ["UTM source", touch.utmSource], [es ? "Medio" : "Medium", touch.utmMedium],
    [es ? "Campaña" : "Campaign", touch.utmCampaign], [es ? "Contenido" : "Content", touch.utmContent],
    [es ? "Término suministrado" : "Supplied term", touch.utmTerm],
    [es ? "Página de entrada" : "Landing page", touch.landingPage],
    [es ? "Host referente" : "Referring host", touch.referringHost],
    ["QR ID", touch.qrId], [es ? "Ubicación QR etiquetada" : "Tagged QR placement", touch.qrPlacement],
  ];
  return <section className="border-t pt-4" data-testid="acquisition-touch">
    <h3 className="mb-3 font-semibold">{title}</h3>
    <dl className="grid min-w-0 gap-3 md:grid-cols-2">{fields.map(([label, value]) =>
      <div className="min-w-0" key={label}><dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="text-sm [overflow-wrap:anywhere]">{value || missing}</dd></div>)}</dl>
  </section>;
}
