import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, Circle, Loader2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/hooks/useAuth";

type Lang = "en" | "es";
type Setup = {
  prerequisites: {
    apiKey: boolean; accountId: boolean; webhookRegistered: boolean; webhookSecret: boolean;
    migrationOff: boolean; outboundApproved: boolean;
  };
  blockedReason: string | null;
  webhookUrl: string | null;
  registrationState: string;
  accountId: string | null;
};
type RegistrationResult = { registered: true; endpointId: string; webhookUrl: string; secret?: string };

const labels = {
  en: {
    title: "Live payment setup", description: "Readiness checks only — opening this card makes no provider request.",
    loading: "Checking setup", retry: "Retry", error: "Setup status could not be loaded.",
    complete: "Ready", incomplete: "Setup needed",
    apiKey: "Toku API key", accountId: "Toku account ID", webhookRegistered: "Webhook registered",
    webhookSecret: "Webhook signing secret", migrationOff: "Migration pause is off", outboundApproved: "Outbound operations approved",
    register: "Register webhook", superOnly: "Super-admin confirmation required",
    blocked: "Registration is unavailable until all setup gates are clear and a webhook URL is provided.",
    confirmTitle: "Register Toku webhook?", confirmDescription: "This sends a real registration request to Toku. No customer will be contacted. Only continue if you are authorized to register this endpoint.",
    confirmCheck: "I confirm this provider registration is intended.", cancel: "Cancel", confirm: "Register with Toku",
    oneTime: "One-time signing secret", secretNote: "Copy it now and save it as TOKU_WEBHOOK_SECRET in Replit Secrets. It will not be shown again.",
    copied: "Copied", copy: "Copy secret", done: "Done", registered: "Webhook registered. No customer message was sent.",
    genericError: "Registration could not be completed. No success was assumed.",
    url: "Webhook URL", endpoint: "Endpoint ID",
  },
  es: {
    title: "Configuración de cobros reales", description: "Solo verifica disponibilidad; abrir esta tarjeta no consulta al proveedor.",
    loading: "Verificando configuración", retry: "Reintentar", error: "No se pudo cargar el estado de configuración.",
    complete: "Listo", incomplete: "Requiere configuración",
    apiKey: "Clave API de Toku", accountId: "ID de cuenta de Toku", webhookRegistered: "Webhook registrado",
    webhookSecret: "Secreto de firma del webhook", migrationOff: "Pausa de migración desactivada", outboundApproved: "Operaciones salientes aprobadas",
    register: "Registrar webhook", superOnly: "Se requiere confirmación de superadministración",
    blocked: "El registro no está disponible hasta completar los requisitos y contar con una URL de webhook.",
    confirmTitle: "¿Registrar el webhook de Toku?", confirmDescription: "Esto enviará una solicitud real de registro a Toku. No se contactará a ningún cliente. Continúa solo si tienes autorización para registrar este endpoint.",
    confirmCheck: "Confirmo que deseo registrar este endpoint con el proveedor.", cancel: "Cancelar", confirm: "Registrar con Toku",
    oneTime: "Secreto de firma de un solo uso", secretNote: "Cópialo ahora y guárdalo como TOKU_WEBHOOK_SECRET en Replit Secrets. No volverá a mostrarse.",
    copied: "Copiado", copy: "Copiar secreto", done: "Listo", registered: "Webhook registrado. No se envió ningún mensaje a clientes.",
    genericError: "No se pudo completar el registro. No se asumió ningún éxito.",
    url: "URL del webhook", endpoint: "ID del endpoint",
  },
} satisfies Record<Lang, Record<string, string>>;

const requirementOrder = ["apiKey", "accountId", "webhookRegistered", "webhookSecret", "migrationOff", "outboundApproved"] as const;
const setupReasons: Record<Lang, Record<string, string>> = {
  en: {
    missing_key: "Add TOKU_API_KEY in Replit Secrets.",
    activation_required: "Live Toku calls need separate outbound approval and activation evidence.",
    account_setup: "Configure the account ID and enabled payment methods.",
    migration: "Outgoing Toku calls are paused by migration safety.",
    canonical_origin_required: "Configure the verified public origin and redirect allowlist.",
    published_app_required: "Register the webhook from the published application, not development.",
  },
  es: {
    missing_key: "Agrega TOKU_API_KEY en Replit Secrets.",
    activation_required: "Las llamadas reales a Toku requieren aprobación saliente y evidencia de activación por separado.",
    account_setup: "Configura el ID de cuenta y los métodos de pago habilitados.",
    migration: "La protección de migración mantiene pausadas las llamadas a Toku.",
    canonical_origin_required: "Configura el dominio público verificado y la lista de redirecciones permitidas.",
    published_app_required: "Registra el webhook desde la aplicación publicada, no desde desarrollo.",
  },
};

export function TokuSetupStatus({ lang }: { lang: Lang }) {
  const t = labels[lang];
  const { user, sessionData, isImpersonated } = useAuth();
  const activeRole = isImpersonated ? sessionData?.operatorAccess?.activePlatformRole : user?.activePlatformRole;
  const activePermissions = isImpersonated ? sessionData?.operatorAccess?.effectivePermissions : user?.effectivePermissions;
  const canRegister = !isImpersonated && activeRole === "super_admin" && !!activePermissions?.includes("*");
  const setup = useQuery<Setup>({ queryKey: ["/api/admin/toku/setup"] });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [secret, setSecret] = useState("");
  const [registrationInfo, setRegistrationInfo] = useState<Pick<RegistrationResult, "endpointId" | "webhookUrl"> | null>(null);
  const blocked = !!setup.data?.blockedReason || !setup.data?.webhookUrl;

  const registration = useMutation({
    mutationFn: async (): Promise<Pick<RegistrationResult, "endpointId" | "webhookUrl">> => {
      try {
        const result = await (await apiRequest("POST", "/api/admin/toku/webhook-registration", { confirmed: true })).json() as RegistrationResult;
        setSecret(result.secret || "");
        setRegistrationInfo({ endpointId: result.endpointId, webhookUrl: result.webhookUrl });
        return { endpointId: result.endpointId, webhookUrl: result.webhookUrl };
      } catch {
        throw new Error("registration-failed");
      }
    },
    onSuccess: () => {
      setConfirmOpen(false);
      setConfirmed(false);
      void setup.refetch();
    },
    onError: () => {
      // Never expose a provider response or secret through a toast or inline error.
    },
  });

  const closeConfirmation = () => { setConfirmOpen(false); setConfirmed(false); };
  const clearSecret = () => setSecret("");
  useEffect(() => () => { setSecret(""); }, []);

  return <>
    <Card className="workspace-card border-[#d9d0df]">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base text-[#24152e]"><ShieldCheck className="h-4 w-4 text-[#4e2069]"/>{t.title}</CardTitle>
            <CardDescription className="mt-1">{t.description}</CardDescription>
          </div>
          {setup.data && <Badge variant="outline" className={requirementOrder.every((key) => setup.data!.prerequisites[key]) ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-amber-300 bg-amber-50 text-amber-900"}>
            {requirementOrder.every((key) => setup.data!.prerequisites[key]) ? t.complete : t.incomplete}
          </Badge>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {setup.isLoading && <div aria-label={t.loading} className="grid gap-3 sm:grid-cols-2">{requirementOrder.slice(0, 4).map((key) => <div key={key} className="workspace-skeleton h-8 rounded-md"/> )}</div>}
        {setup.isError && <Alert variant="destructive"><AlertCircle className="h-4 w-4"/><AlertDescription className="flex flex-wrap items-center justify-between gap-3">{t.error}<Button size="sm" variant="outline" onClick={() => void setup.refetch()}>{t.retry}</Button></AlertDescription></Alert>}
        {setup.data && <>
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {requirementOrder.map((key) => {
              const present = setup.data!.prerequisites[key];
              return <div key={key} className="flex items-center gap-2 text-sm">
                {present ? <Check className="h-4 w-4 shrink-0 text-emerald-700"/> : <Circle className="h-4 w-4 shrink-0 text-[#8b7d92]"/>}
                <span className={present ? "text-[#34243d]" : "text-[#6d6075]"}>{t[key]}</span>
                <span className="sr-only">{present ? t.complete : t.incomplete}</span>
              </div>;
            })}
          </div>
          {setup.data.blockedReason && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><AlertCircle className="h-4 w-4"/><AlertDescription>{setupReasons[lang][setup.data.blockedReason] || t.blocked}</AlertDescription></Alert>}
          <div className="flex flex-col gap-3 border-t border-[#e8e0eb] pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#6d6075]">{canRegister ? (blocked ? t.blocked : "") : t.superOnly}</p>
            <Button size="sm" onClick={() => { setConfirmed(false); setConfirmOpen(true); }} disabled={!canRegister || blocked || registration.isPending || setup.isFetching} className="bg-[#4e2069] text-white hover:bg-[#3e1955]">
              {registration.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{t.register}
            </Button>
          </div>
        </>}
        {registration.isError && <Alert variant="destructive"><AlertCircle className="h-4 w-4"/><AlertDescription>{t.genericError}</AlertDescription></Alert>}
        {registrationInfo && <Alert className="border-emerald-300 bg-emerald-50 text-emerald-950"><Check className="h-4 w-4"/><AlertDescription className="space-y-1">
          <strong>{t.registered}</strong>
          <div className="break-all text-xs">{t.endpoint}: {registrationInfo.endpointId}</div>
          <div className="break-all text-xs">{t.url}: {registrationInfo.webhookUrl}</div>
        </AlertDescription></Alert>}
        {secret && <Alert className="border-amber-300 bg-amber-50 text-amber-950"><ShieldCheck className="h-4 w-4"/><AlertDescription className="w-full space-y-2">
          <strong>{t.oneTime}</strong><p className="text-xs">{t.secretNote}</p>
          <code className="block max-h-24 select-all overflow-auto break-all rounded bg-white/80 p-2 font-mono text-xs">{secret}</code>
          <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(secret); }}>{t.copy}</Button>
          <Button size="sm" variant="ghost" onClick={clearSecret}>{t.done}</Button>
        </AlertDescription></Alert>}
      </CardContent>
    </Card>
    <Dialog open={confirmOpen} onOpenChange={(open) => open ? setConfirmOpen(true) : closeConfirmation()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t.confirmTitle}</DialogTitle><DialogDescription>{t.confirmDescription}</DialogDescription></DialogHeader>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#e8e0eb] p-3 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1 accent-[#4e2069]"/>
          <span>{t.confirmCheck}</span>
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={closeConfirmation}>{t.cancel}</Button>
          <Button disabled={!confirmed || registration.isPending} onClick={() => registration.mutate()} className="bg-[#ff6c00] text-[#24152e] hover:bg-[#eb6400]">
            {registration.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
