import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformSelect } from "@/components/ui/platform-select";
import { paymentPolicyText } from "@shared/quoteFinance";
import { Button } from "@/components/ui/button";
import { publicPaymentUrl } from "@shared/finalOffer";

export type QuotePaymentFields = {
  paymentInstructions: string; paymentAuthorization: string; paymentProvider: string;
  hostedUrl: string; linkVerification: string;
};

/** The one collection request for the outgoing quotation, never a price editor. */
export function QuotePaymentPreparation({ value, onChange, disabled, lang }: {
  value: QuotePaymentFields; onChange: (value: Partial<QuotePaymentFields>) => void;
  disabled: boolean; lang: "es" | "en";
}) {
  const es = lang === "es";
  return <fieldset disabled={disabled} className="space-y-3 rounded-lg border p-3" data-testid="quote-payment-preparation">
    <legend className="px-1 font-semibold">{es ? "Pago del cliente" : "Customer payment"}</legend>
    <p className="text-xs">{es
      ? "Sin enlace, se indicará que se proporcionará por separado. No se crea un cobro ni se acredita pago."
      : "Without a link, the quotation says it will be provided separately. No charge is created or payment recorded."}</p>
    <Label htmlFor="guided-payment-provider">{es ? "Enlace para este pago" : "Link for this payment"}</Label>
    <PlatformSelect id="guided-payment-provider" value={value.paymentProvider}
      onChange={e => onChange({ paymentProvider: e.target.value, paymentInstructions: "",
        paymentAuthorization: "", hostedUrl: "", linkVerification: "" })}>
      <option value="existing">{es ? "Pegar enlace" : "Paste link"}</option>
      <option value="toku">{es ? "Generar con TOKU" : "Generate with TOKU"}</option>
    </PlatformSelect>
    {value.paymentProvider === "toku" && <div className="space-y-2">
      <p role="status" className="text-xs">{es ? "TOKU no está conectado para generar enlaces aquí. Pega un enlace existente o continúa sin enlace; se proporcionará por separado." : "TOKU is not connected to generate links here. Paste an existing link or continue without one; it will be provided separately."}</p>
      <Button type="button" variant="outline" onClick={() => onChange({ paymentProvider: "existing" })}>{es ? "Usar enlace existente" : "Use existing link"}</Button>
    </div>}
    {value.paymentProvider !== "toku" && <>
      <Label htmlFor="guided-payment-url">{es ? "Enlace de pago existente" : "Existing payment link"}</Label>
      <Input id="guided-payment-url" type="url" placeholder="https://…" value={value.hostedUrl} onChange={e => onChange({ hostedUrl: e.target.value })} />
      {!!value.hostedUrl.trim() && !publicPaymentUrl(value.hostedUrl.trim()) && <p role="alert" className="text-xs text-red-800">{es
        ? "Usa una URL HTTPS pública sin credenciales."
        : "Use a public HTTPS URL without credentials."}</p>}
      <p className="text-xs">{es
        ? "Comprueba cliente, total, moneda y vigencia contra el acuerdo guardado. Al preparar se incluirá en correo y WhatsApp; pegarlo no verifica al proveedor. Los enlaces vencidos son solo archivo."
        : "Check customer, total, currency and validity against the saved agreement. Preparing includes it in email and WhatsApp; pasting is not provider verification. Expired links are archive-only."}</p>
    </>}
    <details className="text-xs"><summary>{es ? "Condiciones del pago" : "Payment conditions"}</summary>
      <p className="mt-2">{paymentPolicyText(lang)}</p></details>
  </fieldset>;
}
