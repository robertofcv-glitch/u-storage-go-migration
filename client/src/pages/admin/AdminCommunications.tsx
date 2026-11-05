import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Redirect } from "wouter";
import { useTranslation } from "react-i18next";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { CatalogTemplatePreview } from "@/components/admin/CatalogTemplatePreview";
import { TemplateRevisionReview } from "@/components/admin/TemplateRevisionReview";
import { EmailInbox } from "@/components/admin/email-inbox/EmailInbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { canManageCommunicationSettings, canReadCommunicationContent, canReadCommunicationInbox } from "@shared/communicationAccess";
import type { EmailPath } from "@shared/emailDeliveryInventory";
import { AlertCircle, ArrowRight, ChevronDown, Clock3, FileText, Mail, RefreshCw, Save, ShieldCheck, Settings2 } from "lucide-react";

type PriorityKey = "quote.pre_quote_received" | "reviewed_final_quote" | "paid_service_confirmation";
type EditorialCopy = { introEs: string; closingEs: string; introEn: string; closingEn: string };
type EditorialMap = Record<string, EditorialCopy>;

interface EmailTemplate {
  id: string;
  templateKey: string;
  category: string;
  channel: string;
  sendMode: string;
  triggerId: string | null;
  nameEn: string | null;
  nameEs: string | null;
  subjectEn: string;
  subjectEs: string;
  bodyHtmlEn: string;
  bodyHtmlEs: string;
  bodyTextEn: string | null;
  bodyTextEs: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface EmailTrigger {
  id: string;
  eventKey: string;
  eventNameEn?: string;
  eventNameEs?: string;
  eventDescriptionEn?: string;
  eventDescriptionEs?: string;
  channel?: string;
  templateId?: string | null;
  isEnabled?: boolean;
  delayMinutes?: number;
  recipientType?: string;
  executable: false;
}

interface WorkspaceResponse {
  paths: EmailPath[];
  templates: EmailTemplate[];
  triggers: EmailTrigger[];
  editorial: EditorialMap;
  availability: { ready: boolean; reason: string };
}

interface SystemPreview {
  key: string;
  title: string;
  purpose: string;
  channel: string;
  subject: string;
  html: string;
  text: string;
}

interface PreviewResponse {
  previews: SystemPreview[];
  language: "es" | "en";
  synthetic: true;
}

interface BrandReviewResponse {
  before: EmailTemplate;
  proposed: EmailTemplate;
  applied: false;
  instruction?: string;
}

type TemplateDraft = {
  templateKey: string;
  nameEs: string;
  nameEn: string;
  subjectEs: string;
  subjectEn: string;
  bodyHtmlEs: string;
  bodyHtmlEn: string;
  bodyTextEs: string;
  bodyTextEn: string;
};

const PRIORITIES: { key: PriorityKey; titleEs: string; titleEn: string; noteEs: string; noteEn: string }[] = [
  {
    key: "quote.pre_quote_received",
    titleEs: "Recepción de pre-cotización",
    titleEn: "Pre-quote received",
    noteEs: "Acuse de recepción; no confirma una reserva, una oferta final ni un pago.",
    noteEn: "Receipt acknowledgement; it does not confirm a booking, final offer, or payment.",
  },
  {
    key: "reviewed_final_quote",
    titleEs: "Oferta final revisada",
    titleEn: "Reviewed final offer",
    noteEs: "La oferta financiera y su PDF congelado siguen protegidos y los prepara el flujo autorizado.",
    noteEn: "The financial offer and its frozen PDF remain protected and are prepared by the authorized workflow.",
  },
  {
    key: "paid_service_confirmation",
    titleEs: "Confirmación de servicio pagado",
    titleEn: "Paid service confirmation",
    noteEs: "Se genera tras la verificación del pago; no garantiza que el servicio ya tenga asignación.",
    noteEn: "Generated after payment verification; it does not guarantee that the service is assigned.",
  },
];

const EMPTY_COPY: EditorialCopy = { introEs: "", closingEs: "", introEn: "", closingEn: "" };

const emptyTemplate = (): TemplateDraft => ({
  templateKey: "", nameEs: "", nameEn: "", subjectEs: "", subjectEn: "",
  bodyHtmlEs: "", bodyHtmlEn: "", bodyTextEs: "", bodyTextEn: "",
});

function requestErrorMessage(body: unknown, fallback: string) {
  if (body && typeof body === "object") {
    const error = body as { message?: unknown; error?: unknown };
    if (typeof error.message === "string" && error.message.trim()) return error.message;
    if (typeof error.error === "string" && error.error.trim()) return error.error;
  }
  return fallback;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "include", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(requestErrorMessage(body, `Request failed (${response.status})`));
  return body as T;
}

function priorityLabel(pathId: string, isEs: boolean) {
  const known: Record<string, { es: string; en: string }> = {
    "quote.intake-receipt": { es: "Recepción de pre-cotización", en: "Pre-quote receipt" },
    "quote.final-offer": { es: "Oferta final revisada", en: "Reviewed final offer" },
    "service.paid-confirmation": { es: "Confirmación de servicio pagado", en: "Paid service confirmation" },
  };
  return known[pathId]?.[isEs ? "es" : "en"];
}

const PATH_COPY: Record<string, { es: string; en: string; descriptionEs: string; descriptionEn: string }> = {
  "quote.intake-receipt": { es: "Acuse de pre-cotización", en: "Pre-quote acknowledgement", descriptionEs: "Acuse de recepción después de enviar una solicitud; no es una reserva ni una oferta.", descriptionEn: "Acknowledges a submitted request; it is not a booking or an offer." },
  "quote.final-offer": { es: "Oferta final revisada", en: "Reviewed final offer", descriptionEs: "La oferta aprobada y su PDF correspondiente se preparan y envían mediante una acción autorizada.", descriptionEn: "The approved offer and its matching PDF are prepared and sent through an authorized action." },
  "service.paid-confirmation": { es: "Confirmación tras pago verificado", en: "Verified-payment confirmation", descriptionEs: "El flujo procesa confirmaciones vinculadas a pagos verificados; no garantiza asignación del servicio.", descriptionEn: "The workflow processes confirmations tied to verified payments; it does not guarantee service assignment." },
  "quote.payment-followup": { es: "Seguimiento de pago solicitado", en: "Requested payment follow-up", descriptionEs: "Un operador solicita el recordatorio; los controles financieros y de plazo se vuelven a comprobar.", descriptionEn: "An operator requests the reminder; finance and timing checks run again." },
  "company.team-invitation": { es: "Invitación al equipo de empresa", en: "Company team invitation", descriptionEs: "Se prepara al crear una invitación explícita para una persona del equipo.", descriptionEn: "Prepared when an explicit invitation is created for a team member." },
  "mover.team-invitation": { es: "Invitación al equipo de Mover", en: "Mover team invitation", descriptionEs: "Se envía o reenvía mediante una acción explícita de invitación.", descriptionEn: "Sent or resent through an explicit invitation action." },
  "admin.invitation": { es: "Invitación de administrador aprobada", en: "Approved administrator invitation", descriptionEs: "Personal autorizado revisa y envía o reenvía una invitación vigente.", descriptionEn: "Authorized staff review and send or resend a current invitation." },
  "admin.invitation-only": { es: "Vía limitada para invitación de administrador", en: "Narrow administrator-invitation path", descriptionEs: "Capacidad limitada para invitaciones aprobadas; no habilita el buzón general.", descriptionEn: "A narrow capability for approved invitations; it does not enable general email." },
  "sourcing.bid-invitation": { es: "Invitación a oportunidad de oferta", en: "Bid opportunity invitation", descriptionEs: "Se envía explícitamente una invitación vigente a un Mover seleccionado.", descriptionEn: "A current invitation is explicitly sent to a selected Mover." },
  "catalog.manual": { es: "Mensaje de catálogo manual", en: "Manual catalog message", descriptionEs: "Correo manual para destinatarios seleccionados; el catálogo no crea un evento automático.", descriptionEn: "Manual email to selected recipients; the catalog does not create an automatic event." },
  "inbox.human": { es: "Respuesta desde el buzón", en: "Human inbox reply", descriptionEs: "Personal revisa destinatarios y redacta cada respuesta antes del envío.", descriptionEn: "Staff review recipients and compose each reply before sending." },
  "quote.legacy-estimate-pdf": { es: "PDF de estimación heredado", en: "Legacy estimate PDF", descriptionEs: "Acción explícita heredada; no demuestra la entrega de una oferta final revisada.", descriptionEn: "Legacy explicit action; does not establish delivery of a reviewed final offer." },
  "auth.clerk.verification": { es: "Verificación de cuenta", en: "Account verification", descriptionEs: "Mensaje de autenticación gestionado por el proveedor.", descriptionEn: "Authentication message managed by the provider." },
  "auth.clerk.sign-in-code": { es: "Código de acceso", en: "Sign-in code", descriptionEs: "Desafío de autenticación gestionado por el proveedor.", descriptionEn: "Authentication challenge managed by the provider." },
  "auth.clerk.password-recovery": { es: "Recuperación de acceso", en: "Account recovery", descriptionEs: "Recuperación gestionada por el proveedor, no por el catálogo de correo.", descriptionEn: "Recovery managed by the provider, not the email catalog." },
};

const AUTOMATIC_PATHS = new Set(["quote.intake-receipt", "service.paid-confirmation"]);
const PRIORITY_PATH_KEYS: Record<string, PriorityKey> = {
  "quote.intake-receipt": "quote.pre_quote_received",
  "quote.final-offer": "reviewed_final_quote",
  "service.paid-confirmation": "paid_service_confirmation",
};

function isSecondaryPath(path: EmailPath) {
  return path.id.startsWith("legacy.") || path.id === "quote.legacy-estimate-pdf";
}

function InboxOnlyCommunications() {
  const { i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  return (
    <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
      <div className="space-y-5">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{isEs ? "ATENCIÓN AL CLIENTE" : "CUSTOMER CARE"}</p>
          <h1 className="mt-1 text-2xl font-semibold">{isEs ? "Buzón de comunicaciones" : "Communications inbox"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{isEs ? "Conversaciones reales y herramientas de respuesta autorizadas." : "Real conversations and authorized reply tools."}</p>
        </header>
        <EmailInbox />
      </div>
    </DashboardLayout>
  );
}

export default function AdminCommunications() {
  const identity = useCurrentIdentity();
  const effectivePermissions = identity.data?.isImpersonated
    ? identity.data.operatorAccess?.effectivePermissions || []
    : identity.data?.user?.effectivePermissions || [];
  const canInbox = canReadCommunicationInbox(effectivePermissions);
  const canContent = canReadCommunicationContent(effectivePermissions);
  const canManageSettings = canManageCommunicationSettings(effectivePermissions);
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const hasTechnicalAlias = ["connection", "settings", "configuration"].includes(params.get("tab") || "")
    || (typeof window !== "undefined" && ["#connection", "#settings", "#configuration"].includes(window.location.hash));

  if (hasTechnicalAlias) return <Redirect to="/admin/dashboard/communication-settings" />;
  if (identity.isLoading) {
    return <div className="min-h-[40vh] animate-pulse p-8"><div className="workspace-skeleton h-24 rounded-xl" /></div>;
  }
  if (canContent && params.get("tab") === "inbox" && canInbox) return <InboxOnlyCommunications />;
  if (canContent) return <CommunicationsContent showInboxLink={canInbox} showSettingsLink={canManageSettings} />;
  if (canInbox) return <InboxOnlyCommunications />;
  return null;
}

function CommunicationsContent({ showInboxLink, showSettingsLink }: { showInboxLink: boolean; showSettingsLink: boolean }) {
  const { i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const queryClient = useQueryClient();
  const [editorialDraft, setEditorialDraft] = useState<EditorialMap>({});
  const [previewLanguage, setPreviewLanguage] = useState<"es" | "en">("es");
  const [previewDetail, setPreviewDetail] = useState<"full" | "minimal">("full");
  const [previewResult, setPreviewResult] = useState<PreviewResponse | null>(null);
  const [previewContext, setPreviewContext] = useState<{ language: "es" | "en"; content: "full" | "minimal" } | null>(null);
  const previewRevision = useRef(0);
  const [activeTab, setActiveTab] = useState("templates");
  const [pendingPriorityFocus, setPendingPriorityFocus] = useState<PriorityKey | null>(null);
  const [templateEditorOpen, setTemplateEditorOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<EmailTemplate | null>(null);
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft>(emptyTemplate());
  const [templatePreviewLanguage, setTemplatePreviewLanguage] = useState<"es" | "en">("es");
  const [brandReviewResult, setBrandReviewResult] = useState<BrandReviewResponse | null>(null);

  const workspaceQuery = useQuery<WorkspaceResponse>({
    queryKey: ["/api/admin/communication-workspace"],
    queryFn: () => fetchJson<WorkspaceResponse>("/api/admin/communication-workspace"),
  });
  const workspace = workspaceQuery.data;

  const saveEditorial = useMutation({
    mutationFn: async ({ key, copy }: { key: PriorityKey; copy: EditorialCopy }) =>
      fetchJson<{ editorial?: EditorialMap }>(`/api/admin/communication-editorial/${encodeURIComponent(key)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(copy),
      }),
    onSuccess: (_result, variables) => {
      queryClient.setQueryData<WorkspaceResponse>(["/api/admin/communication-workspace"], (old) => old ? {
        ...old,
        editorial: { ...old.editorial, [variables.key]: variables.copy },
      } : old);
    },
  });

  const previewMutation = useMutation({
    mutationFn: (payload: { language: "es" | "en"; content: "full" | "minimal"; editorial: EditorialMap; revision: number }) =>
      fetchJson<PreviewResponse>("/api/admin/communication-previews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: payload.language, content: payload.content, editorial: payload.editorial }),
      }),
    onSuccess: (result, variables) => {
      if (variables.revision !== previewRevision.current) return;
      setPreviewResult(result);
      setPreviewContext({ language: result.language, content: variables.content });
    },
  });

  const brandReviewMutation = useMutation({
    mutationFn: (id: string) => fetchJson<BrandReviewResponse>(`/api/admin/email-templates/${encodeURIComponent(id)}/brand-review`),
    onSuccess: setBrandReviewResult,
  });

  const saveTemplate = useMutation({
    mutationFn: async ({ id, draft }: { id?: string; draft: TemplateDraft }) => {
      const payload = {
        ...draft,
        bodyTextEs: draft.bodyTextEs || null,
        bodyTextEn: draft.bodyTextEn || null,
        channel: editingTemplate?.channel || "email",
        sendMode: editingTemplate?.sendMode || "manual",
        category: editingTemplate?.category || "transactional",
      };
      return fetchJson<EmailTemplate>(id ? `/api/admin/email-templates/${encodeURIComponent(id)}` : "/api/admin/email-templates", {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setTemplateEditorOpen(false);
      setEditingTemplate(null);
      setTemplateDraft(emptyTemplate());
      void queryClient.invalidateQueries({ queryKey: ["/api/admin/communication-workspace"] });
    },
  });

  const openTemplateEditor = (template?: EmailTemplate) => {
    setEditingTemplate(template || null);
    setBrandReviewResult(null);
    brandReviewMutation.reset();
    setTemplateDraft(template ? {
      templateKey: template.templateKey,
      nameEs: template.nameEs || "",
      nameEn: template.nameEn || "",
      subjectEs: template.subjectEs || "",
      subjectEn: template.subjectEn || "",
      bodyHtmlEs: template.bodyHtmlEs || "",
      bodyHtmlEn: template.bodyHtmlEn || "",
      bodyTextEs: template.bodyTextEs || "",
      bodyTextEn: template.bodyTextEn || "",
    } : emptyTemplate());
    setTemplatePreviewLanguage("es");
    setTemplateEditorOpen(true);
  };

  const previousEditorial = (key: string): EditorialCopy => workspace?.editorial?.[key] || EMPTY_COPY;
  const canSaveTemplate = !!templateDraft.templateKey.trim() && !!templateDraft.nameEs.trim()
    && !!templateDraft.subjectEs.trim() && !!templateDraft.bodyHtmlEs.trim();
  const clearPreview = () => {
    previewRevision.current += 1;
    setPreviewResult(null);
    setPreviewContext(null);
    previewMutation.reset();
  };
  const updateEditorial = (key: PriorityKey, field: keyof EditorialCopy, value: string, draft: EditorialCopy) => {
    clearPreview();
    setEditorialDraft((old) => ({ ...old, [key]: { ...draft, [field]: value } }));
  };
  const openPriorityEditor = (key: PriorityKey) => {
    setPendingPriorityFocus(key);
    setActiveTab("templates");
  };

  useEffect(() => {
    if (activeTab !== "templates" || !pendingPriorityFocus) return;
    const target = document.getElementById(`priority-${pendingPriorityFocus}`);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.focus({ preventScroll: true });
    setPendingPriorityFocus(null);
  }, [activeTab, pendingPriorityFocus]);

  return (
    <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
      <main className="mx-auto min-w-0 w-full max-w-7xl space-y-6 break-words pb-12 [overflow-wrap:anywhere] [&_button]:whitespace-normal">
        <header className="flex flex-col justify-between gap-4 border-b border-border/70 pb-5 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{isEs ? "OPERACIONES · COMUNICACIONES" : "OPERATIONS · COMMUNICATIONS"}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">{isEs ? "Mensajes bajo control" : "Messages, under control"}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {isEs ? "Edita solo el texto editorial. Los importes, avisos de pago, enlaces, PDF y etapas del proceso permanecen protegidos." : "Edit only the editorial copy. Amounts, payment notices, links, PDFs, and lifecycle steps stay protected."}
            </p>
          </div>
          <nav aria-label={isEs ? "Herramientas de comunicaciones" : "Communications tools"} className="flex flex-wrap gap-2">
            {showInboxLink && <Link href="/admin/dashboard/communications?tab=inbox" className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-muted">
              <Mail className="h-4 w-4" />{isEs ? "Buzón" : "Inbox"}<ArrowRight className="h-3.5 w-3.5" />
            </Link>}
            {showSettingsLink && <Link href="/admin/dashboard/communication-settings" className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-muted">
              <Settings2 className="h-4 w-4" />{isEs ? "Ajustes técnicos" : "Technical settings"}
            </Link>}
          </nav>
        </header>

        {workspaceQuery.isLoading ? (
          <div className="space-y-4" aria-label={isEs ? "Cargando comunicaciones" : "Loading communications"}>
            <div className="h-14 animate-pulse rounded-lg bg-muted/70" />
            <div className="h-56 animate-pulse rounded-xl bg-muted/50" />
          </div>
        ) : workspaceQuery.isError ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/[0.035] p-5 sm:flex-row sm:items-center">
            <AlertCircle className="h-5 w-5 text-destructive" />
            <div className="flex-1">
              <p className="font-medium">{isEs ? "No se pudo cargar el espacio de trabajo" : "Could not load the workspace"}</p>
              <p role="alert" className="mt-1 text-sm text-muted-foreground">{workspaceQuery.error instanceof Error ? workspaceQuery.error.message : "Request failed"}</p>
            </div>
            <Button variant="outline" onClick={() => void workspaceQuery.refetch()} disabled={workspaceQuery.isFetching}>
              <RefreshCw className="mr-2 h-4 w-4" />{isEs ? "Reintentar" : "Retry"}
            </Button>
          </div>
        ) : workspace ? (
          <>
            <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <Card className="border-primary/20 bg-primary/[0.025]">
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><ShieldCheck className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{isEs ? "Contenido transaccional protegido" : "Protected transactional content"}</p>
                    <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{isEs
                      ? "Esta pantalla no cambia importes, condiciones, destinos, enlaces, documentos ni el ciclo de vida."
                      : "This screen does not change amounts, terms, recipients, links, documents, or lifecycle behavior."}</p>
                  </div>
                  <Badge variant={workspace.availability.ready ? "secondary" : "outline"} className="w-fit shrink-0">
                    {workspace.availability.ready ? (isEs ? "Disponibilidad informada" : "Availability reported") : (isEs ? "Disponibilidad limitada" : "Limited availability")}
                  </Badge>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">{isEs ? "Estado de disponibilidad" : "Availability status"}</p>
                  <p className="mt-2 text-sm leading-relaxed">{workspace.availability.reason || (isEs ? "Sin detalle adicional informado." : "No additional reason reported.")}</p>
                  <p className="mt-2 text-xs text-muted-foreground">{isEs ? "La configuración guardada no prueba que un mensaje se haya enviado o recibido." : "Saved configuration does not prove that a message was sent or received."}</p>
                </CardContent>
              </Card>
            </section>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
              <TabsList className="grid h-auto w-full max-w-md grid-cols-2 p-1">
                <TabsTrigger value="templates" className="min-h-11">{isEs ? "Plantillas" : "Templates"}</TabsTrigger>
                <TabsTrigger value="triggers" className="min-h-11">{isEs ? "Disparadores" : "Triggers"}</TabsTrigger>
              </TabsList>
              <TabsContent value="templates" className="space-y-6">
                <section className="space-y-4">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{isEs ? "CONTENIDO DE TRES HITOS" : "THREE MILESTONE MESSAGES"}</p>
                      <h2 className="mt-1 text-xl font-semibold">{isEs ? "Texto introductorio y cierre" : "Introductory and closing copy"}</h2>
                      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{isEs
                        ? "Solo estos cuatro fragmentos por hito son editables. Revisa el antes y el propuesto; la vista previa usa el renderizador real con cambios aún sin guardar."
                        : "Only these four fragments per milestone are editable. Review before and proposed copy; preview uses the actual renderer with unsaved changes."}</p>
                    </div>
                    <Badge variant="outline" className="w-fit gap-1.5"><ShieldCheck className="h-3.5 w-3.5" />{isEs ? "Finanzas y avisos protegidos" : "Finance and notices protected"}</Badge>
                  </div>

                  <div className="space-y-4">
                    {PRIORITIES.map((priority, index) => {
                      const saved = previousEditorial(priority.key);
                      const draft = editorialDraft[priority.key] || saved;
                      const dirty = (["introEs", "closingEs", "introEn", "closingEn"] as const).some((field) => draft[field] !== saved[field]);
                      const isSaving = saveEditorial.isPending && saveEditorial.variables?.key === priority.key;
                      return (
                        <Card id={`priority-${priority.key}`} tabIndex={-1} key={priority.key} className="scroll-mt-24 overflow-hidden focus-visible:outline-none">
                          <CardHeader className="border-b bg-muted/20 px-4 py-4 sm:px-5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <p className="text-xs font-medium text-primary">{String(index + 1).padStart(2, "0")} / {isEs ? "HITO" : "MILESTONE"}</p>
                                <CardTitle className="mt-1 text-lg">{isEs ? priority.titleEs : priority.titleEn}</CardTitle>
                                <CardDescription className="mt-1 max-w-3xl leading-relaxed">{isEs ? priority.noteEs : priority.noteEn}</CardDescription>
                              </div>
                              <code className="rounded bg-background px-2 py-1 text-[11px] text-muted-foreground">{priority.key}</code>
                            </div>
                          </CardHeader>
                          <CardContent className="space-y-5 p-4 sm:p-5">
                            <div className="grid gap-4 lg:grid-cols-2">
                              <CopyField label={isEs ? "Introducción · español" : "Introduction · Spanish"} value={draft.introEs} required onChange={(value) => updateEditorial(priority.key, "introEs", value, draft)} />
                              <CopyField label={isEs ? "Cierre · español" : "Closing · Spanish"} value={draft.closingEs} required onChange={(value) => updateEditorial(priority.key, "closingEs", value, draft)} />
                            </div>
                            <details className="rounded-lg border bg-muted/[0.12]">
                              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-sm font-medium">
                                <span>{isEs ? "Campos futuros en inglés" : "Future English fields"}</span><ChevronDown className="h-4 w-4 text-muted-foreground" />
                              </summary>
                              <div className="grid gap-4 border-t p-3 lg:grid-cols-2">
                                <CopyField label="Introduction · English" value={draft.introEn} onChange={(value) => updateEditorial(priority.key, "introEn", value, draft)} />
                                <CopyField label="Closing · English" value={draft.closingEn} onChange={(value) => updateEditorial(priority.key, "closingEn", value, draft)} />
                                <p className="text-xs leading-relaxed text-muted-foreground lg:col-span-2">{isEs ? "El inglés solo se ofrece para vista previa sintética; no está habilitado para envíos." : "English is preview-only and is not enabled for sending."}</p>
                              </div>
                            </details>

                            <div className="rounded-lg border border-dashed p-3 sm:p-4">
                              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                                <div>
                                  <p className="text-sm font-medium">{isEs ? "Revisión antes de guardar" : "Review before saving"}</p>
                                  <p className="mt-1 text-xs text-muted-foreground">{isEs ? "Compara el texto guardado con la propuesta." : "Compare saved copy with the proposal."}</p>
                                </div>
                                <Button type="button" size="sm" variant="outline" onClick={() => { clearPreview(); setEditorialDraft((old) => ({ ...old, [priority.key]: { ...saved } })); }} disabled={!dirty}>
                                  {isEs ? "Descartar cambios" : "Discard changes"}
                                </Button>
                              </div>
                              {dirty ? <div className="mt-4 grid gap-3 md:grid-cols-2">
                                {(["introEs", "closingEs", "introEn", "closingEn"] as const).filter((field) => draft[field] !== saved[field]).map((field) =>
                                  <div key={field} className="min-w-0 rounded-md border bg-background p-3">
                                    <p className="text-xs font-semibold">{field.replace(/([A-Z])/g, " $1")}</p>
                                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                      <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">{isEs ? "Anterior" : "Previous"}</p><p className="mt-1 whitespace-pre-wrap break-words text-xs">{saved[field] || "—"}</p></div>
                                      <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">{isEs ? "Propuesto" : "Proposed"}</p><p className="mt-1 whitespace-pre-wrap break-words text-xs">{draft[field] || "—"}</p></div>
                                    </div>
                                  </div>)}
                              </div> : <p className="mt-3 text-xs text-muted-foreground">{isEs ? "Sin cambios pendientes." : "No pending changes."}</p>}
                              {saveEditorial.isError && saveEditorial.variables?.key === priority.key && <p role="alert" className="mt-3 text-sm text-destructive">{saveEditorial.error.message}</p>}
                              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                                <p className="text-xs text-muted-foreground">{isEs ? "Máximo 1.200 caracteres por campo. Se requiere introducción y cierre en español." : "1,200 characters maximum per field. Spanish introduction and closing are required."}</p>
                                <Button type="button" size="sm" onClick={() => saveEditorial.mutate({ key: priority.key, copy: draft })} disabled={!dirty || !draft.introEs.trim() || !draft.closingEs.trim() || Object.values(draft).some((value) => value.length > 1200) || saveEditorial.isPending}>
                                  <Save className="mr-2 h-4 w-4" />{isSaving ? (isEs ? "Guardando…" : "Saving…") : (isEs ? "Guardar texto editorial" : "Save editorial copy")}
                                </Button>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{isEs ? "RENDERIZADO REAL · DATOS SINTÉTICOS" : "ACTUAL RENDERER · SYNTHETIC DATA"}</p>
                      <h2 className="mt-1 text-xl font-semibold">{isEs ? "Vista previa sin guardar" : "Preview without saving"}</h2>
                      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{isEs ? "La propuesta se envía al renderizador real, sin destinatarios ni cambios de estado." : "The proposal is sent to the actual renderer, without recipients or state changes."}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:flex">
                      <Select value={previewLanguage} onValueChange={(value) => { clearPreview(); setPreviewLanguage(value as "es" | "en"); }}>
                        <SelectTrigger className="min-h-10 w-full sm:w-36" aria-label={isEs ? "Idioma de vista previa" : "Preview language"}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="es">Español</SelectItem><SelectItem value="en">English · preview</SelectItem></SelectContent>
                      </Select>
                      <Select value={previewDetail} onValueChange={(value) => { clearPreview(); setPreviewDetail(value as "full" | "minimal"); }}>
                        <SelectTrigger className="min-h-10 w-full sm:w-36" aria-label={isEs ? "Detalle de vista previa" : "Preview detail"}><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="full">{isEs ? "Completo" : "Full"}</SelectItem><SelectItem value="minimal">{isEs ? "Mínimo" : "Minimal"}</SelectItem></SelectContent>
                      </Select>
                    </div>
                  </div>
                  {previewLanguage === "en" && <p className="rounded-md border border-amber-400/40 bg-amber-50/70 px-3 py-2 text-sm text-amber-950">{isEs ? "Inglés: vista previa sintética solamente; los envíos siguen en español." : "English: synthetic preview only; sending remains Spanish."}</p>}
                  <Button type="button" onClick={() => {
                    setPreviewResult(null);
                    setPreviewContext(null);
                    previewMutation.mutate({ language: previewLanguage, content: previewDetail, editorial: editorialDraft, revision: previewRevision.current });
                  }} disabled={previewMutation.isPending}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${previewMutation.isPending ? "animate-spin" : ""}`} />{previewMutation.isPending ? (isEs ? "Renderizando…" : "Rendering…") : (isEs ? "Renderizar propuesta actual" : "Render current proposal")}
                  </Button>
                  {previewMutation.isError && <p role="alert" className="text-sm text-destructive">{previewMutation.error.message}</p>}
                  {previewResult && previewContext && <div className="space-y-4">
                    <p className="rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                      {isEs ? "Propuesta renderizada · sin envío · idioma de respuesta:" : "Rendered proposal · not sent · response language:"} {previewResult.language}
                      {" · "}{isEs ? "detalle:" : "detail:"} {previewContext.content === "full" ? (isEs ? "completo" : "full") : (isEs ? "mínimo" : "minimal")}
                    </p>
                    {previewResult.previews.map((preview) => {
                      const priority = PRIORITIES.find((item) => item.key === preview.key);
                      return <article key={preview.key} className="overflow-hidden rounded-lg border">
                        <header className="border-b bg-muted/20 p-3 sm:p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div><h3 className="font-semibold">{priority ? (isEs ? priority.titleEs : priority.titleEn) : preview.title}</h3><p className="mt-1 max-w-3xl text-sm text-muted-foreground">{preview.purpose}</p></div>
                            <Badge variant="outline">{preview.channel}</Badge>
                          </div>
                          <p className="mt-3 break-words rounded border bg-background px-3 py-2 text-sm"><span className="font-semibold">{isEs ? "Asunto" : "Subject"}:</span> {preview.subject}</p>
                          <p className="mt-2 font-mono text-[10px] text-muted-foreground">{preview.key}</p>
                        </header>
                        <div className="p-3 sm:p-4">
                          <iframe title={`${preview.title} — ${previewLanguage}`} srcDoc={preview.html} sandbox="" referrerPolicy="no-referrer" className="block h-[520px] w-full rounded border bg-white" />
                          <details className="mt-3 rounded border">
                            <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm font-medium">{isEs ? "Ver texto sin formato" : "Inspect plain text"}</summary>
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t p-3 text-xs">{preview.text}</pre>
                          </details>
                        </div>
                      </article>;
                    })}
                  </div>}
                  {!previewResult && !previewMutation.isPending && <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">{isEs ? "Renderiza para revisar la propuesta actual. Cualquier edición o cambio de idioma/detalle invalida la vista previa. No confirma entrega." : "Render the current proposal. Any edit or language/detail change invalidates the preview. It does not confirm delivery."}</p>}
                </section>

                <section className="space-y-3">
                  <details className="rounded-lg border">
                    <summary className="cursor-pointer px-4 py-3 font-medium">{isEs ? "Otros mensajes reales e identidad de contenido" : "Other actual messages and content ownership"}</summary>
                    <div className="space-y-3 border-t p-3">
                      {workspace.paths.filter(path => !isSecondaryPath(path) && !PRIORITY_PATH_KEYS[path.id]).map(path =>
                        <PathCard key={path.id} path={path} isEs={isEs} availability={workspace.availability} onPriorityClick={openPriorityEditor} />)}
                    </div>
                  </details>
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                    <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{isEs ? "CATÁLOGO SECUNDARIO" : "SECONDARY CATALOG"}</p>
                      <h2 className="mt-1 text-xl font-semibold">{isEs ? "Plantillas manuales guardadas" : "Stored manual templates"}</h2>
                      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{isEs
                        ? "Son registros de catálogo heredados o personalizados: no están conectados a estos hitos ni crean automatización. Guardar aquí no envía mensajes."
                        : "These are legacy or custom catalog records: they are not connected to these milestones and do not create automation. Saving does not send messages."}</p></div>
                    <Button type="button" onClick={() => openTemplateEditor()}><FileText className="mr-2 h-4 w-4" />{isEs ? "Nueva plantilla manual" : "New manual template"}</Button>
                  </div>
                  {workspace.templates.length ? <div className="divide-y rounded-lg border">
                    {workspace.templates.map((template) => <article key={template.id} className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium">{template.nameEs || template.nameEn || template.templateKey}</h3>
                          <Badge variant="outline">{template.channel} · {template.sendMode}</Badge>
                          <Badge variant="secondary">{isEs ? "Sin dispatcher activo" : "No active dispatcher"}</Badge>
                        </div>
                        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{template.templateKey}</p>
                        <p className="mt-1 text-sm text-muted-foreground">{template.subjectEs || (isEs ? "Sin asunto en español" : "No Spanish subject")}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{isEs
                          ? `Audiencia: clientes, personal o Movers seleccionados. ${template.channel === "email" ? "Composición manual; sin evento automático. Contenido editable; envío sujeto a autorización técnica y valores requeridos." : "Canal sin ejecutor de catálogo; contenido almacenado editable, no operativo."}`
                          : `Audience: explicitly selected customers, staff or Movers. ${template.channel === "email" ? "Manual composition; no automatic event. Editable content; sending requires technical authorization and required values." : "No catalog dispatcher for this channel; editable stored content, nonoperational."}`}</p>
                      </div>
                      <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => openTemplateEditor(template)}>{isEs ? "Editar contenido" : "Edit content"}</Button>
                    </article>)}
                  </div> : <div className="rounded-lg border border-dashed px-5 py-8 text-center">
                    <FileText className="mx-auto h-6 w-6 text-muted-foreground" />
                    <p className="mt-2 font-medium">{isEs ? "Aún no hay plantillas de catálogo" : "No catalog templates yet"}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{isEs ? "Crear una plantilla la deja en modo manual; no activa un flujo." : "A new template stays manual; it does not activate a workflow."}</p>
                  </div>}
                </section>
              </TabsContent>

              <TabsContent value="triggers" className="space-y-6">
                <section>
                  <div className="mb-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{isEs ? "INVENTARIO OBSERVADO" : "OBSERVED INVENTORY"}</p>
                    <h2 className="mt-1 text-xl font-semibold">{isEs ? "Rutas reales de entrega" : "Actual delivery paths"}</h2>
                    <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{isEs
                      ? "Cada fila describe una ruta, su destinatario, acción, contenido, canal y posibilidad de edición. La disponibilidad se muestra como evidencia informada, no como garantía de entrega."
                      : "Each row describes a path, audience, action, content, channel, and editability. Availability is reported evidence, not a delivery guarantee."}</p>
                  </div>
                  <div className="space-y-3">
                    {workspace.paths.filter((path) => !isSecondaryPath(path)).map((path) =>
                      <PathCard key={path.id} path={path} isEs={isEs} availability={workspace.availability} onPriorityClick={openPriorityEditor} />)}
                  </div>
                  {!!workspace.paths.some(isSecondaryPath) && <details className="mt-4 rounded-lg border bg-muted/[0.12]">
                    <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm font-medium">
                      <span>{isEs ? "Rutas heredadas o sin despacho actual" : "Legacy paths or paths without a current dispatcher"}</span>
                      <Badge variant="outline">{workspace.paths.filter(isSecondaryPath).length}</Badge>
                    </summary>
                    <div className="space-y-3 border-t p-3 sm:p-4">
                      <p className="text-sm text-muted-foreground">{isEs
                        ? "Se conservan para dar contexto histórico. No representan envíos disponibles ni se editan desde esta lista."
                        : "Shown for historical context. These do not represent available sends and are not edited here."}</p>
                      {workspace.paths.filter(isSecondaryPath).map((path) =>
                        <PathCard key={path.id} path={path} isEs={isEs} availability={workspace.availability} onPriorityClick={openPriorityEditor} />)}
                    </div>
                  </details>}
                </section>

                <section>
                  <details className="rounded-lg border bg-muted/[0.12]">
                    <summary className="flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-3 p-4">
                      <div><h2 className="font-semibold">{isEs ? "Registros de disparadores almacenados" : "Stored trigger records"}</h2>
                      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{isEs
                        ? "Registros almacenados, no ejecutables. No se ofrecen controles de activación ni de edición porque ningún runtime los consume."
                        : "Stored records, not executable. No activation or edit controls are offered because no runtime consumes them."}</p></div>
                      <Badge variant="outline" className="gap-1.5"><Clock3 className="h-3.5 w-3.5" />{isEs ? `${workspace.triggers.length} · no ejecutables` : `${workspace.triggers.length} · not executable`}</Badge>
                    </summary>
                    <div className="space-y-3 border-t p-4">
                      {workspace.triggers.length ? <div className="space-y-2">
                    {workspace.triggers.map((trigger) => <article key={trigger.id} className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{(isEs ? trigger.eventNameEs : trigger.eventNameEn) || trigger.eventKey}</h3><Badge variant="outline">{trigger.channel || "email"}</Badge><Badge variant="secondary">{isEs ? "Inactivo · no ejecutable" : "Inactive · non-executable"}</Badge></div>
                        <p className="mt-1 text-sm text-muted-foreground">{(isEs ? trigger.eventDescriptionEs : trigger.eventDescriptionEn) || (isEs ? "No hay descripción almacenada." : "No stored description.")}</p>
                        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{trigger.eventKey}{trigger.templateId ? ` · template ${trigger.templateId}` : ""}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">{isEs ? "Sin dispatcher" : "No dispatcher"}</p>
                    </article>)}
                  </div> : <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">{isEs ? "No hay registros de disparadores." : "No trigger records."}</div>}
                    </div>
                  </details>
                </section>
              </TabsContent>
            </Tabs>

            <footer className="rounded-lg border border-dashed bg-muted/[0.12] p-4 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">{isEs ? "Pendiente de revisión del responsable" : "Pending owner review"}</p>
              <p className="mt-1">{isEs ? "Las ideas pendientes no cambian el comportamiento. No se habilita una automatización ni se sustituye el contenido protegido desde aquí." : "Pending ideas do not change behavior. No automation is enabled and protected content is not replaced here."}</p>
              <p className="mt-2">{isEs
                ? "Sin aprobar: bienvenida adicional; avisos genéricos de estado, ofertas recibidas/aceptadas; cancelación, cierre, rechazo de ofertas y revisión de Mover; solicitudes de reseñas y recordatorios; avisos de pago fallido o vencido. Sin calendario ni envíos nuevos."
                : "Not approved: additional welcome; generic status and bid-received/accepted notices; cancellation, completion, bid rejection and Mover review; rating requests and reminders; payment-failure or expiry notices. No schedule or new sends."}</p>
            </footer>
          </>
        ) : null}

        <Dialog open={templateEditorOpen} onOpenChange={setTemplateEditorOpen}>
          <DialogContent className="max-h-[92dvh] max-w-5xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editingTemplate ? (isEs ? "Editar contenido de catálogo" : "Edit catalog content") : (isEs ? "Crear plantilla manual" : "Create manual template")}</DialogTitle>
              <DialogDescription>{editingTemplate
                ? (isEs
                  ? "Solo cambia el contenido localizado. Canal, modo, categoría, estado y clave guardados se conservan; no hay dispatcher activo ni se envía nada."
                  : "Only localized content changes. Saved channel, mode, category, status, and key are retained; there is no active dispatcher and nothing is sent.")
                : (isEs
                  ? "Se crea como correo manual. No crea disparadores, no activa automatización ni envía mensajes."
                  : "Created as a manual email. This does not create triggers, enable automation, or send messages.")}</DialogDescription>
            </DialogHeader>
            <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); saveTemplate.mutate({ id: editingTemplate?.id, draft: templateDraft }); }}>
              {editingTemplate ? <div className="grid gap-2 rounded-md border bg-muted/[0.12] p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <p><span className="text-muted-foreground">{isEs ? "Canal" : "Channel"}:</span> {editingTemplate.channel}</p>
                <p><span className="text-muted-foreground">{isEs ? "Modo" : "Mode"}:</span> {editingTemplate.sendMode}</p>
                <p><span className="text-muted-foreground">{isEs ? "Categoría" : "Category"}:</span> {editingTemplate.category}</p>
                <p><span className="text-muted-foreground">{isEs ? "Activo guardado" : "Saved active flag"}:</span> {editingTemplate.isActive ? (isEs ? "Sí" : "Yes") : (isEs ? "No" : "No")}</p>
                {editingTemplate.channel !== "email" && <p className="text-amber-900 sm:col-span-2 lg:col-span-4">{isEs
                  ? "Esta plantilla conserva su canal existente. Editar aquí no habilita WhatsApp ni otro dispatcher."
                  : "This template keeps its existing channel. Editing here does not enable WhatsApp or another dispatcher."}</p>}
              </div> : <p className="rounded-md border bg-muted/[0.12] p-3 text-sm text-muted-foreground">
                {isEs ? "Se guardará con canal correo, modo manual y categoría transaccional." : "Saved with email channel, manual mode, and transactional category."}
              </p>}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="template-key">{isEs ? "Clave estable" : "Stable key"}</Label><Input id="template-key" value={templateDraft.templateKey} disabled={!!editingTemplate} maxLength={100} required onChange={(event) => setTemplateDraft((old) => ({ ...old, templateKey: event.target.value }))} /></div>
                <div className="space-y-2"><Label htmlFor="template-name-es">{isEs ? "Nombre en español" : "Spanish name"}</Label><Input id="template-name-es" value={templateDraft.nameEs} required maxLength={180} onChange={(event) => setTemplateDraft((old) => ({ ...old, nameEs: event.target.value }))} /></div>
                <div className="space-y-2"><Label htmlFor="template-subject-es">{isEs ? "Asunto en español" : "Spanish subject"}</Label><Input id="template-subject-es" value={templateDraft.subjectEs} required maxLength={500} onChange={(event) => setTemplateDraft((old) => ({ ...old, subjectEs: event.target.value }))} /></div>
                <div className="space-y-2"><Label htmlFor="template-html-es">{isEs ? "HTML en español" : "Spanish HTML"}</Label><Textarea id="template-html-es" value={templateDraft.bodyHtmlEs} required rows={7} onChange={(event) => setTemplateDraft((old) => ({ ...old, bodyHtmlEs: event.target.value }))} /></div>
              </div>
              <details className="rounded-lg border">
                <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-medium">{isEs ? "Campos futuros en inglés y texto plano" : "Future English and plain-text fields"}</summary>
                <div className="grid gap-4 border-t p-4 sm:grid-cols-2">
                  <p className="text-sm leading-relaxed text-muted-foreground sm:col-span-2">{isEs
                    ? "Los campos en inglés son opcionales y solo para vista previa; no habilitan envíos en inglés."
                    : "English fields are optional and preview-only; they do not enable English sending."}</p>
                  <div className="space-y-2"><Label htmlFor="template-name-en">Name · English</Label><Input id="template-name-en" value={templateDraft.nameEn} maxLength={180} onChange={(event) => setTemplateDraft((old) => ({ ...old, nameEn: event.target.value }))} /></div>
                  <div className="space-y-2"><Label htmlFor="template-subject-en">Subject · English</Label><Input id="template-subject-en" value={templateDraft.subjectEn} maxLength={500} onChange={(event) => setTemplateDraft((old) => ({ ...old, subjectEn: event.target.value }))} /></div>
                  <div className="space-y-2"><Label htmlFor="template-html-en">HTML · English</Label><Textarea id="template-html-en" value={templateDraft.bodyHtmlEn} rows={5} onChange={(event) => setTemplateDraft((old) => ({ ...old, bodyHtmlEn: event.target.value }))} /></div>
                  <div className="space-y-2"><Label htmlFor="template-text-es">Texto plano · español</Label><Textarea id="template-text-es" value={templateDraft.bodyTextEs} rows={5} onChange={(event) => setTemplateDraft((old) => ({ ...old, bodyTextEs: event.target.value }))} /></div>
                  <div className="space-y-2"><Label htmlFor="template-text-en">Plain text · English</Label><Textarea id="template-text-en" value={templateDraft.bodyTextEn} rows={5} onChange={(event) => setTemplateDraft((old) => ({ ...old, bodyTextEn: event.target.value }))} /></div>
                </div>
              </details>
              <p className="rounded-md border border-primary/20 bg-primary/[0.025] p-3 text-sm leading-relaxed">
                <span className="font-medium">{isEs ? "Variables disponibles en envío manual:" : "Variables available for manual sends:"}</span>{" "}
                <code className="rounded bg-muted px-1">{'{{userName}}'}</code>{" "}
                <code className="rounded bg-muted px-1">{'{{userEmail}}'}</code>.
                {" "}{isEs
                  ? "Otros campos históricos (por ejemplo cotización, fechas, importes o enlaces) requieren datos de un flujo real; una plantilla manual no los proporciona."
                  : "Other historical fields (such as quote data, dates, amounts, or links) require data from a real workflow; a manual template does not provide them."}
              </p>
              {editingTemplate && <section className="space-y-3 rounded-lg border p-4">
                <div>
                  <h3 className="font-medium">{isEs ? "Revisión de marca guardada" : "Stored-template brand review"}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{isEs
                    ? "Consulta una propuesta para esta plantilla guardada. La revisión solo compara; no aplica ni guarda cambios."
                    : "Inspect a proposal for this stored template. Review only compares; it never applies or saves changes."}</p>
                </div>
                <Button type="button" variant="outline" onClick={() => { setBrandReviewResult(null); brandReviewMutation.mutate(editingTemplate.id); }} disabled={brandReviewMutation.isPending}>
                  {brandReviewMutation.isPending ? (isEs ? "Preparando revisión…" : "Preparing review…") : (isEs ? "Revisar actualización de marca" : "Review brand update")}
                </Button>
                {brandReviewMutation.isError && <p role="alert" className="text-sm text-destructive">{brandReviewMutation.error.message}</p>}
                {brandReviewResult && <>
                  <p className="text-xs text-muted-foreground">{brandReviewResult.instruction || (isEs ? "Propuesta no aplicada. Guardar requiere una acción explícita aparte." : "Proposal not applied. Saving requires a separate explicit action.")}</p>
                  <TemplateRevisionReview before={brandReviewResult.before} description={isEs
                    ? "Propuesta de marca para este registro guardado. Esta comparación es de solo lectura: no cambia el borrador ni aplica o guarda la propuesta."
                    : "Brand proposal for this stored record. This comparison is read-only: it does not change the draft or apply/save the proposal."} after={{
                    subjectEs: brandReviewResult.proposed.subjectEs,
                    subjectEn: brandReviewResult.proposed.subjectEn,
                    bodyHtmlEs: brandReviewResult.proposed.bodyHtmlEs,
                    bodyHtmlEn: brandReviewResult.proposed.bodyHtmlEn,
                    bodyTextEs: brandReviewResult.proposed.bodyTextEs,
                    bodyTextEn: brandReviewResult.proposed.bodyTextEn,
                  }} />
                </>}
              </section>}
              {editingTemplate && <TemplateRevisionReview before={editingTemplate} description={isEs
                ? "Compara los campos editados. Guardar contenido aplica solo el borrador revisado; no cambia canal, modo, clave ni automatización."
                : "Compare edited fields. Saving content applies only the reviewed draft; it does not change channel, mode, key, or automation."} after={{
                subjectEs: templateDraft.subjectEs, subjectEn: templateDraft.subjectEn,
                bodyHtmlEs: templateDraft.bodyHtmlEs, bodyHtmlEn: templateDraft.bodyHtmlEn,
                bodyTextEs: templateDraft.bodyTextEs || null, bodyTextEn: templateDraft.bodyTextEn || null,
              }} />}
              <section className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div><h3 className="font-medium">{isEs ? "Vista previa de catálogo" : "Catalog preview"}</h3><p className="mt-1 text-xs text-muted-foreground">{isEs ? "Sintética y solo para revisión; no envía." : "Synthetic and for review only; does not send."}</p></div>
                  <Select value={templatePreviewLanguage} onValueChange={(value) => setTemplatePreviewLanguage(value as "es" | "en")}>
                    <SelectTrigger className="min-h-10 w-full sm:w-44"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="es">Español</SelectItem><SelectItem value="en">English · preview only</SelectItem></SelectContent>
                  </Select>
                </div>
                <CatalogTemplatePreview content={{
                  subjectEs: templateDraft.subjectEs, subjectEn: templateDraft.subjectEn,
                  bodyHtmlEs: templateDraft.bodyHtmlEs, bodyHtmlEn: templateDraft.bodyHtmlEn,
                  bodyTextEs: templateDraft.bodyTextEs || null, bodyTextEn: templateDraft.bodyTextEn || null,
                }} language={templatePreviewLanguage} />
              </section>
              {saveTemplate.isError && <p role="alert" className="text-sm text-destructive">{saveTemplate.error.message}</p>}
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setTemplateEditorOpen(false)}>{isEs ? "Cancelar" : "Cancel"}</Button>
                <Button type="submit" disabled={!canSaveTemplate || saveTemplate.isPending}>
                  {saveTemplate.isPending
                    ? (isEs ? "Guardando…" : "Saving…")
                    : editingTemplate
                      ? (isEs ? "Guardar solo contenido" : "Save content only")
                      : (isEs ? "Guardar como manual" : "Save as manual")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </main>
    </DashboardLayout>
  );
}

function CopyField({ label, value, onChange, required = false }: { label: string; value: string; onChange: (value: string) => void; required?: boolean }) {
  const inputId = useId();
  return <div className="space-y-2">
    <Label htmlFor={inputId}>{label}{required ? " *" : ""}</Label>
    <Textarea id={inputId} value={value} maxLength={1200} rows={3} required={required} onChange={(event) => onChange(event.target.value)} className="resize-y" />
    <p className="text-right text-[11px] text-muted-foreground">{value.length}/1200</p>
  </div>;
}

function PathCard({ path, isEs, availability, onPriorityClick }: {
  path: EmailPath;
  isEs: boolean;
  availability: WorkspaceResponse["availability"];
  onPriorityClick: (key: PriorityKey) => void;
}) {
  const copy = PATH_COPY[path.id];
  const title = priorityLabel(path.id, true) || copy?.es || path.purpose;
  const description = copy?.descriptionEs || path.purpose;
  const channel = path.sender === "clerk" ? (isEs ? "Autenticación de proveedor" : "Provider authentication") : (isEs ? "Correo electrónico" : "Email");
  const operation = path.sender === "clerk"
    ? (isEs ? "Flujo gestionado por proveedor" : "Provider-managed flow")
    : path.reachability !== "reachable"
      ? (isEs ? "Sin dispatcher actual" : "No current dispatcher")
      : AUTOMATIC_PATHS.has(path.id)
        ? (isEs ? "Procesamiento automático" : "Automatic processing")
        : isSecondaryPath(path)
          ? (isEs ? "Ruta heredada · no tomar como envío vigente" : "Legacy path · not a current send")
          : (isEs ? "Acción deliberada del personal o del usuario" : "Deliberate staff or user action");
  const pathAvailability = path.sender === "clerk"
    ? (isEs ? "La entrega la controla el proveedor de autenticación; el estado del buzón no la verifica." : "Delivery belongs to the authentication provider; mailbox status does not verify it.")
    : path.sender === "invitation-only-binding"
      ? (isEs ? "Requiere aprobación y verificación independientes en producción; no se infiere del buzón general." : "Requires independent production approval and verification; not inferred from the general mailbox.")
    : availability.ready
    ? (isEs
      ? "La disponibilidad general se informa como lista; esta ruta requiere comprobación propia antes de cualquier envío."
      : "General availability is reported as ready; this path requires its own checks before any send.")
    : (isEs
      ? `Envío no disponible: ${availability.reason || "la disponibilidad general no está confirmada."}`
      : `Sending unavailable: ${availability.reason || "general availability is not confirmed."}`);
  const priorityKey = PRIORITY_PATH_KEYS[path.id];
  const editability = {
    "system-code": priorityKey
      ? (isEs ? "Sistema: intro/cierre editables; resto protegido" : "System: intro/closing editable; remainder protected")
      : (isEs ? "Contenido del sistema protegido; sin editor de catálogo" : "Protected system content; no catalog editor"),
    catalog: isEs ? "Catálogo editable · solo manual" : "Editable catalog · manual only",
    human: isEs ? "Redactado por personal" : "Staff-composed",
    provider: isEs ? "Gestionado por proveedor" : "Provider-managed",
  }[path.editability];
  const reachability = {
    reachable: isEs ? "Ruta disponible según inventario" : "Reachable per inventory",
    "guarded-legacy": isEs ? "Heredada y bloqueada" : "Legacy and guarded",
    "no-caller": isEs ? "Sin llamada actual" : "No current caller",
    "provider-managed": isEs ? "Disponibilidad del proveedor" : "Provider availability",
  }[path.reachability];
  return <details className="group overflow-hidden rounded-lg border bg-card">
    <summary className="flex min-h-[4.5rem] cursor-pointer list-none flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><Mail className="h-4 w-4" /></span>
        <div className="min-w-0">
          <h3 className="font-medium">{title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
          {!isEs && copy && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{copy.en} · {copy.descriptionEn}</p>}
          <p className="mt-1 text-xs text-muted-foreground">{isEs ? "Audiencia" : "Audience"}: {path.audience} <span className="mx-1">·</span>{channel}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-11 sm:pl-0">
        <Badge variant="outline">{operation}</Badge>
        <span className="text-xs text-muted-foreground">{isEs ? "Detalles" : "Details"}</span>
        <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </div>
    </summary>
    <div className="grid gap-x-6 gap-y-4 border-t bg-muted/[0.12] p-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="sm:col-span-2 lg:col-span-3 rounded-md border bg-background p-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{isEs ? "Disponibilidad para envío" : "Send availability"}</p>
        <p className={`mt-1 text-sm leading-relaxed ${availability.ready ? "" : "font-medium text-destructive"}`}>{pathAvailability}</p>
      </div>
      <PathFact label={isEs ? "Tipo de acción" : "Action type"} value={operation} />
      <PathFact label={isEs ? "Acción" : "Action"} value={path.action} />
      <PathFact label={isEs ? "Audiencia" : "Audience"} value={path.audience} />
      <PathFact label={isEs ? "Canal / identidad" : "Channel / identity"} value={`${channel} · ${path.identity}`} />
      <PathFact label={isEs ? "Fuente de contenido" : "Content source"} value={path.contentSource} />
      <PathFact label={isEs ? "Edición" : "Editability"} value={editability} />
      <PathFact label={isEs ? "Ejecución / dispatcher" : "Execution / dispatcher"} value={path.dispatcher || (isEs ? "Ninguno informado" : "None reported")} />
      <PathFact label={isEs ? "Alcance del inventario · no es disponibilidad de envío" : "Inventory reachability · not send availability"} value={reachability} />
      <PathFact label={isEs ? "Idioma" : "Language"} value={path.language} />
      <PathFact label={isEs ? "Evidencia" : "Evidence"} value={path.evidenceSource} />
      <div className="sm:col-span-2 lg:col-span-3"><PathFact label={isEs ? "Referencias de origen" : "Source references"} value={path.sourceRefs.join(" · ")} /></div>
      {priorityKey && <div className="sm:col-span-2 lg:col-span-3">
        <Button type="button" variant="outline" size="sm" onClick={() => onPriorityClick(priorityKey)}>
          {isEs ? "Abrir introducción y cierre editables" : "Open editable introduction and closing"}<ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>}
    </div>
  </details>;
}

function PathFact({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm leading-relaxed">{value}</p></div>;
}
