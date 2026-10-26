import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AlertTriangle, ArrowLeft, MapPin } from "lucide-react";
import type { CoverageResult } from "./coverage-api";
import { CoverageRecoveryMap } from "./CoverageRecoveryMap";
import "./coverage-recovery.css";
import { CoverageCommercialContact } from "./CoverageCommercialContact";

export function CoverageRecoveryDialog({ open, onOpenChange, onChangeAddress, code, evidence }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChangeAddress: () => void;
  code?: string;
  evidence?: CoverageResult | null;
}) {
  const { i18n } = useTranslation();
  const es = i18n.language === "es";
  const outside = code === "COVERAGE_OUTSIDE";
  const intercity = code === "COVERAGE_INTERCITY_DISABLED";
  const providerUnavailable = code === "COVERAGE_PROVIDER_UNAVAILABLE" || code === "COVERAGE_SETUP_UNAVAILABLE";
  const unresolved = code === "COVERAGE_UNRESOLVED" || code === "COVERAGE_AMBIGUOUS";
  const returnFocus = useRef<HTMLElement | null>(null);
  const title = outside
    ? (es ? "Esta dirección queda fuera del área" : "This address is outside the service area")
    : intercity
      ? (es ? "Por ahora, solo dentro de una ciudad" : "For now, service is within one city")
      : providerUnavailable
        ? (es ? "No se pudo consultar el servicio" : "Service coverage could not be checked")
        : unresolved
          ? (es ? "Confirma la dirección" : "Confirm the address")
          : (es ? "Revisemos tu ruta" : "Let’s review your route");
  const description = outside
    ? (es ? "Uno de los puntos resueltos queda fuera de las zonas publicadas." : "One of the resolved points is outside the published service areas.")
    : intercity
      ? (es ? "Los traslados entre ciudades no están habilitados. El servicio actual requiere origen y destino en la misma ciudad cubierta." : "Moves between cities are not enabled. Current service requires pickup and destination within the same covered city.")
      : providerUnavailable
        ? (es ? "El proveedor de direcciones o la configuración de cobertura no respondió. No es un rechazo por distancia o cobertura; conserva tu cotización e inténtalo de nuevo." : "The address provider or coverage setup did not respond. This is not an outside-area rejection. Your quote is preserved; please retry.")
        : unresolved
          ? (es ? "No pudimos resolver uno de los puntos con suficiente precisión. Elige una sugerencia de dirección o una sucursal oficial." : "We couldn’t resolve one endpoint precisely. Choose an address suggestion or an official branch.")
          : (es ? "Tu cotización sigue guardada. Revisa las zonas publicadas y cambia una dirección si lo necesitas." : "Your quote is still saved. Review the published areas and change an address if needed.");

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent
      onOpenAutoFocus={() => { returnFocus.current = document.activeElement as HTMLElement | null; }}
      onCloseAutoFocus={event => {
        event.preventDefault();
        returnFocus.current?.focus();
      }}
      className="w-[calc(100vw-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border-[#e5d8c9] bg-[#fffdf9] p-4 shadow-2xl sm:p-6 max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none"
      data-testid="coverage-recovery-dialog"
    >
      <DialogHeader>
        <div className={`mb-1 flex h-10 w-10 items-center justify-center rounded-xl ${providerUnavailable ? "bg-amber-100 text-amber-800" : "bg-orange-100 text-orange-800"}`}>
          {providerUnavailable ? <AlertTriangle className="h-5 w-5" /> : <MapPin className="h-5 w-5" />}
        </div>
        <DialogTitle className="text-[#38291f]">{title}</DialogTitle>
        <DialogDescription className="text-[#66574b]">{description}</DialogDescription>
      </DialogHeader>
      <CoverageRecoveryMap open={open} evidence={evidence} isSpanish={es} />
      {outside && <CoverageCommercialContact isSpanish={es} />}
      <div className="mt-4 flex flex-col-reverse gap-2 border-t border-[#e9ded2] pt-4 sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={() => onOpenChange(false)}>{es ? "Volver a mi cotización" : "Back to my quote"}</Button>
        <Button onClick={onChangeAddress}><ArrowLeft className="mr-2 h-4 w-4" />{es ? "Cambiar dirección" : "Change address"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
