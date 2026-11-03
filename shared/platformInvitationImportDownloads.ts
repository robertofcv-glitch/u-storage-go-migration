import { platformRoleLabel } from "./platformAdmin";
import { MAX_INVITATION_IMPORT_BYTES, MAX_INVITATION_IMPORT_ROWS } from "./platformInvitationImport";
import { STAFF_EMAIL_DOMAINS } from "./staffAccess";

/** Deliberately header-only: downloading must never supply invitation recipients. */
export const PLATFORM_INVITATION_CSV_TEMPLATE = "fullName,email,roleSlug\r\n";

interface AssignableRole { slug: string; name: string }

// Keep custom role labels from becoming Markdown instructions or table syntax.
const markdownText = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_[\]<>|]/g, "\\$&");
const csvCell = (value: string) => `"${value.replaceAll('"', '""')}"`;
const codeSpan = (value: string) => {
  const delimiter = "`".repeat(1 + Math.max(0, ...(value.match(/`+/g) || []).map(run => run.length)));
  return `${delimiter} ${value} ${delimiter}`;
};

/** Uses only the role list already authorized and displayed by the invitation API. */
export function platformInvitationImportGuide(roles: readonly AssignableRole[], language: string): string {
  const es = language.toLowerCase().startsWith("es");
  const roleList = roles.map(role => `- ${markdownText(platformRoleLabel(role, es ? "es" : "en"))}: ${codeSpan(role.slug)}`).join("\n");
  // A reserved invalid domain makes the illustrative row non-importable even
  // when its role is currently assignable. Never derive examples from recipients.
  const example = PLATFORM_INVITATION_CSV_TEMPLATE.trimEnd() + "\n" +
    [es ? 'REEMPLAZAR, Nombre "ilustrativo"' : 'REPLACE, "Illustrative" name',
      "replace-me@example.invalid", roles[0]?.slug || "REPLACE_ROLE_SLUG"].map(csvCell).join(",");
  const domains = STAFF_EMAIL_DOMAINS.map(domain => `@${domain}`).join(", ");
  const limits = `${MAX_INVITATION_IMPORT_ROWS}`;
  const kib = MAX_INVITATION_IMPORT_BYTES / 1024;
  const rules = es
    ? `- Encabezado exacto recomendado, sin traducir: fullName,email,roleSlug.
- fullName: nombre completo proporcionado, entre 2 y 120 caracteres después de quitar espacios al inicio y al final. Conserva acentos y hechos; no inventes personas.
- email: correo válido de hasta 254 caracteres, sin espacios al inicio o al final. Solo estos dominios exactos de personal: ${domains}. No se permiten subdominios. Los correos se normalizan a minúsculas.
- roleSlug: un slug exacto de la lista actual incluida abajo, respetando mayúsculas y minúsculas; no uses una etiqueta traducida. Solicita la elección del rol si falta o es ambigua.
- Cada email debe ser único en el archivo, sin distinguir mayúsculas y minúsculas. No debe tener una invitación existente en borrador o pendiente; revisa el historial antes de guardar. El servidor vuelve a validar los conflictos y los roles.
- Máximo ${limits} filas de datos (sin contar el encabezado) y ${kib} KiB (${MAX_INVITATION_IMPORT_BYTES} bytes) en UTF-8; el tamaño se mide en bytes, no en caracteres.
- Usa UTF-8, comas como separadores y extensión .csv. No subas un libro de Excel (.xlsx/.xls); expórtalo como CSV UTF-8. No traduzcas los encabezados ni los slugs.
- Encierra entre comillas dobles cualquier campo con comas, comillas o saltos de línea. Duplica cada comilla interna: el nombre Ana, "Ejemplo" se escribe "Ana, ""Ejemplo""". No añadas columnas ni instrucciones al CSV.`
    : `- Recommended exact header, never translated: fullName,email,roleSlug.
- fullName: the supplied full name, 2 to 120 characters after trimming leading and trailing whitespace. Preserve accents and facts; do not invent people.
- email: a valid email address of at most 254 characters, without leading or trailing whitespace. Only these exact staff domains: ${domains}. Subdomains are not allowed. Emails are normalized to lowercase.
- roleSlug: an exact, case-sensitive slug from the current list below, not a translated label. Ask for the role choice if missing or ambiguous.
- Each email must be unique within the file, case-insensitively. It must not have an existing draft or pending invitation; check history before saving. The server revalidates conflicts and roles.
- Maximum ${limits} data rows (excluding the header) and ${kib} KiB (${MAX_INVITATION_IMPORT_BYTES} bytes) in UTF-8; size is measured in bytes, not characters.
- Use UTF-8, comma separators and a .csv extension. Do not upload an Excel workbook (.xlsx/.xls); export it as CSV UTF-8. Never translate headers or slugs.
- Double-quote any field containing commas, quotes or line breaks. Double every internal quote: the name Ana, "Example" becomes "Ana, ""Example""". Do not add columns or instructions to the CSV.`;
  const prompt = es
    ? `Transforma la lista que proporcionaré en un CSV de invitaciones siguiendo TODAS estas reglas:
${rules}

Roles actualmente asignables (etiqueta: slug exacto):
${roleList || "(No hay roles asignables; detente y solicita una lista actualizada.)"}

Conserva los hechos proporcionados. No inventes ni deduzcas nombres, correos o elecciones de rol. Si falta un nombre, correo o rol, o hay datos inválidos, duplicados o ambiguos, informa los problemas por separado ANTES de producir un archivo final y solicita las correcciones necesarias. No produzcas el CSV final hasta resolverlos. Si no recibes el historial de invitaciones, indica por separado que queda pendiente comprobar conflictos en la plataforma.
Cuando todos los datos estén completos y válidos, devuelve únicamente el CSV, sin cercas Markdown, prosa ni informes dentro del archivo. Escapa comas y comillas como se indica arriba. Usa solo los slugs actuales suministrados. No crees cuentas, guardes borradores ni envíes invitaciones.

Lista de personas: [PEGAR AQUÍ SOLO DATOS AUTORIZADOS]
Invitaciones en borrador o pendientes conocidas: [PROPORCIONAR SI ESTÁ AUTORIZADO; SI NO, INDICAR NO DISPONIBLE]`
    : `Transform the roster I supply into an invitation CSV following ALL these rules:
${rules}

Currently assignable roles (label: exact slug):
${roleList || "(No assignable roles; stop and request an updated list.)"}

Preserve supplied facts. Do not invent or infer names, emails or role choices. If a name, email or role is missing, or inputs are invalid, duplicated or ambiguous, report the issues separately BEFORE producing a final file and ask for the required corrections. Do not produce the final CSV until they are resolved. If invitation history is not supplied, separately report that conflicts still need checking in the platform.
Once all inputs are complete and valid, output only CSV, without Markdown fences, prose or reports inside the file. Escape commas and quotes as specified above. Use only the supplied current slugs. Do not create accounts, save drafts or send invitations.

Roster: [PASTE ONLY AUTHORIZED DATA HERE]
Known draft or pending invitations: [SUPPLY IF AUTHORIZED; OTHERWISE STATE UNAVAILABLE]`;
  return es
    ? `# Preparar un CSV de invitaciones

## Plantilla en blanco
La plantilla contiene solo el encabezado fullName,email,roleSlug. Debes llenarla con datos revisados antes de subirla; el archivo vacío no se puede importar.

## Formato y validación
${rules}

## Roles disponibles al descargar
${roleList || "No hay roles asignables."}

Esta lista refleja los roles disponibles al descargar la guía. Si cambian, actualiza el panel y vuelve a descargarla; no asumas que un rol antiguo sigue autorizado.

## Ejemplo ilustrativo: REEMPLAZAR TODOS LOS DATOS
No es una persona real ni una fila para importar. El dominio example.invalid es intencionalmente inválido. Sustituye el nombre, el correo y el rol por datos autorizados y revisados; no copies esta fila a tu archivo final.

\`\`\`csv
${example}
\`\`\`

## Revisión, borradores y envío
Descargar los archivos y revisar el CSV localmente no crea cuentas, no guarda invitaciones ni envía correos. Subirlo muestra una vista previa local. Después, “Guardar borradores válidos” guarda registros de invitación, no cuentas activas, y no envía correos. El envío requiere otra acción explícita y una confirmación separada para los borradores guardados; puede estar pausado. Revisa cada fila antes de guardar y confirma los destinatarios antes de enviar.

Para enviar borradores guardados anteriormente, cierra la importación y usa “Enviar invitaciones no enviadas” en el panel. Selecciona hasta 100 destinatarios, revisa sus datos y confirma el envío. No vuelvas a importar esos correos. Se excluyen invitaciones ya enviadas, en cola o con resultados inciertos; revisa los fallos individualmente antes de cualquier reintento.

## Uso seguro de agentes o IA
No compartas datos sensibles de la lista con un servicio de IA no aprobado. Usa solo un servicio autorizado por tu organización y la mínima información permitida. Este texto no conecta ni ejecuta una IA.

## Prompt listo para copiar
Copia solo el bloque siguiente y reemplaza sus campos de entrada; no lo incluyas en el CSV:

\`\`\`text
${prompt}
\`\`\`
`
    : `# Prepare an invitation CSV

## Blank template
The template contains only the fullName,email,roleSlug header. Fill it with reviewed data before uploading; the empty file cannot be imported.

## Format and validation
${rules}

## Roles available at download
${roleList || "No assignable roles."}

This list reflects roles available when the guide was downloaded. If they change, refresh the panel and download again; do not assume an old role remains authorized.

## Illustrative example: REPLACE ALL DATA
This is not a real person or an import-ready row. The example.invalid domain is deliberately invalid. Replace the name, email and role with authorized, reviewed data; do not copy this row into your final file.

\`\`\`csv
${example}
\`\`\`

## Review, drafts and sending
Downloading files and reviewing the CSV locally do not create accounts, save invitations or send email. Uploading shows a local preview. Next, “Save valid drafts” saves invitation records, not active accounts, and sends no email. Sending requires another explicit action and a separate confirmation for saved drafts; it may be paused. Review each row before saving and confirm recipients before sending.

To send previously saved drafts, close import and use “Send unsent invitations” in the panel. Select up to 100 recipients, review their details and confirm sending. Do not re-import those emails. Already sent, queued or uncertain invitations are excluded; review failures individually before any retry.

## Safe agent or AI use
Do not share sensitive roster data with an unapproved AI service. Use only an organization-approved service and the minimum permitted information. This text does not connect to or run an AI.

## Ready-to-copy prompt
Copy only the following block and replace its input placeholders; do not include it in the CSV:

\`\`\`text
${prompt}
\`\`\`
`;
}
