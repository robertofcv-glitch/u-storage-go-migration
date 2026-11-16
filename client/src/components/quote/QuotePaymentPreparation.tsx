import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PlatformSelect } from "@/components/ui/platform-select";
import { paymentPolicyText } from "@shared/quoteFinance";
import { Button } from "@/components/ui/button";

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
      ? "Un solo pago por el total de esta cotización. Aquí se revisan los datos que acompañarán al envío; no se crea un cobro adicional. Si el enlace aún no está listo, se proporcionará por separado."
      : "One payment for this quotation's total. Review the payment details accompanying the send; this does not create an additional charge. If the link is not ready, it will be provided separately."}</p>
    <Label htmlFor="guided-payment-provider">{es ? "Enlace para este pago" : "Link for this payment"}</Label>
    <PlatformSelect id="guided-payment-provider" value={value.paymentProvider}
      onChange={e => onChange({ paymentProvider: e.target.value, paymentInstructions: "",
        paymentAuthorization: "", hostedUrl: "", linkVerification: "" })}>
      <option value="existing">{es ? "Enlace existente o respaldo" : "Existing or backup link"}</option>
      <option value="toku">{es ? "Generar con TOKU" : "Generate with TOKU"}</option>
    </PlatformSelect>
    {value.paymentProvider === "toku" && <div className="space-y-2">
      <p className="text-xs">{es ? "La generación requiere que TOKU esté habilitado y autorizado. Mientras se completa la integración, pega un enlace existente o continúa sin enlace; el envío de la cotización no requiere pago." : "Generation requires TOKU to be enabled and authorized. While integration is being completed, paste an existing link or continue without one; sending a quotation does not require payment."}</p>
      <p className="text-xs">{es ? "¿Ya creaste el enlace? Usa el existente sin solicitar otro cobro. Los enlaces vencidos se conservan en el archivo, no como enlace cobrable." : "Already created the link? Use it without requesting another charge. Expired links belong in the archive, not as a payable link."}</p>
      <Button type="button" variant="outline" onClick={() => onChange({ paymentProvider: "existing" })}>{es ? "Usar enlace existente" : "Use existing link"}</Button>
    </div>}
    {value.paymentProvider !== "toku" && <>
      <Label htmlFor="guided-payment-url">{es ? "Enlace de pago existente" : "Existing payment link"}</Label>
      <Input id="guided-payment-url" type="url" placeholder="https://…" value={value.hostedUrl} onChange={e => onChange({ hostedUrl: e.target.value })} />
      <p className="text-xs">{es ? "Si guardas este enlace en la revisión, aparecerá en el correo y en el mensaje de WhatsApp. Si está vacío, se indicará que se proporcionará por separado." : "When saved in the revision, this link appears in both the email and WhatsApp message. If blank, the message says it will be provided separately."}</p>
      <p className="text-xs">{es ? "Puede ser un enlace TOKU ya creado, incluso anterior a esta cotización. Verifica que siga activo y corresponda al cliente, total y moneda. Pegar un enlace no crea otro cobro ni acredita pago." : "This can be an already-created TOKU link, including one older than this quotation. Verify that it is still active and matches the customer, total and currency. Pasting a link creates no new charge and does not verify payment."}</p>
      <Label htmlFor="guided-payment-instructions">{es ? "Instrucciones autorizadas" : "Authorized instructions"}</Label>
      <Textarea id="guided-payment-instructions" value={value.paymentInstructions} onChange={e => onChange({ paymentInstructions: e.target.value })} />
      {value.hostedUrl.trim() ? <>
        <Label htmlFor="guided-payment-verification">{es ? "Verificación de destinatario, importe y vigencia" : "Recipient, amount and expiry verification"}</Label>
        <Textarea id="guided-payment-verification" value={value.linkVerification} onChange={e => onChange({ linkVerification: e.target.value })} />
      </> : value.paymentInstructions.trim() ? <>
        <Label htmlFor="guided-payment-authorization">{es ? "Autorización de las instrucciones" : "Instructions authorization"}</Label>
        <Textarea id="guided-payment-authorization" value={value.paymentAuthorization} onChange={e => onChange({ paymentAuthorization: e.target.value })} />
      </> : null}
    </>}
    <details className="text-xs"><summary>{es ? "Condiciones del pago" : "Payment conditions"}</summary>
      <p className="mt-2">{paymentPolicyText(lang)}</p></details>
  </fieldset>;
}
