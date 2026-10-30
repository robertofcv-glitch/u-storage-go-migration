import { sendAutomatedSupportEmail } from "./supportInboxSend";
import { emailFrame, emailButton } from "./emailPresentation";

export type CompanyInvitationDelivery = { status: "accepted" | "blocked" | "uncertain" | "not_requested"; message?: string };
export const companyInvitationTransport = { send: sendAutomatedSupportEmail };

/** Only an explicit new invitation may call this. Never scan/replay historical invitations. */
export async function deliverCompanyInvitation(input: {
  requested: boolean; membershipId: string; email: string; invitationPath: string | null;
}): Promise<CompanyInvitationDelivery> {
  if (!input.requested || !input.invitationPath) return { status: "not_requested" };
  try {
    // Configured trusted origin only; never put a request Host into an access link.
    const origin = new URL(process.env.APP_URL || "");
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash)
      return { status: "blocked", message: "Falta configurar el origen seguro de las invitaciones. / Trusted invitation origin is not configured." };
    const link = new URL(input.invitationPath, origin).href;
    await companyInvitationTransport.send(input.email, "U-Storage Go · Invitación a tu empresa",
      emailFrame(`<h1 style="color:#4E2069">Invitación de empresa</h1>
        <p>Inicia sesión con el correo invitado y revisa el acceso antes de aceptar.</p>
        <p>${emailButton(link, "Revisar invitación")}</p>
        <p>Caduca en 7 días.</p>`),
      undefined, `company-invitation:${input.membershipId}`,
      { policy: "transactional", templateKey: "company-team-invitation" });
    return { status: "accepted", message: "El proveedor aceptó el correo; la entrega en bandeja no está confirmada. / Provider accepted the email; inbox delivery is not confirmed." };
  } catch (error: any) {
    const blocked = ["OUTBOUND_PAUSED", "MAILBOX_REQUIRED", "MAILBOX_NOT_FOUND", "CONTROLLED_TEST_ONLY",
      "PROVIDER_ACTIVATION_PAUSED", "TRUSTED_APPLICATION_ORIGIN_REQUIRED"].includes(error?.code) ||
      error?.status === 423 || !process.env.APP_URL;
    return { status: blocked ? "blocked" : "uncertain",
      message: blocked ? "La invitación está creada, pero el envío está bloqueado por la configuración de correo. Puedes copiar el enlace. / Invitation created; email sending is blocked by mail settings. You can copy the link."
        : "La invitación está creada, pero no se pudo confirmar el envío. No se reintentó automáticamente. / Invitation created; sending could not be confirmed. No automatic retry was made." };
  }
}
