import { emailFrame, emailButton, escapeEmail } from "./emailPresentation";
import { safeMailText } from "./supportInboxMime";

export const PLATFORM_INVITATION_COMMUNICATION_VERSION = 3;

/** A new explicit invitation revision only; never re-render historical evidence. */
export function platformInvitationMessage(row: { fullName: string; roleSlug: string }, link: string) {
  const subject = "U-Storage Go · Invitación de administrador";
  const html = emailFrame(`<h1 style="color:#4E2069">Invitación de administrador</h1>
    <p>${escapeEmail(row.fullName)}</p><p>Rol aprobado: <strong>${escapeEmail(row.roleSlug)}</strong></p>
    <p>Crea tu cuenta con el correo corporativo que recibió esta invitación y elige tu propia contraseña. Si ya tienes cuenta, inicia sesión.</p>
    <p>Al verificar tu cuenta desde esta invitación, el acceso asignado se activará automáticamente y entrarás a tu espacio de trabajo.</p>
    <p>${emailButton(link, "Revisar invitación")}</p>
    <p>Caduca en 7 días. Si no esperabas esta invitación, ignórala.</p>`);
  return { subject, html, text: safeMailText(html) };
}
