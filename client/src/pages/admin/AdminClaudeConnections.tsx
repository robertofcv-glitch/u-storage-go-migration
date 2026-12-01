import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Clipboard, Clock3, ExternalLink, KeyRound, LockKeyhole, RefreshCw, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useClaudeConnections, useClaudeConsent, useRevokeClaudeConnection, useSubmitClaudeConsent } from "@/hooks/useClaudeConnections";

const SAFE_ERROR = "No se pudo completar la solicitud. Revisa tu conexión e inténtalo de nuevo.";

function formatDate(value: string | null, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

function ErrorNotice({ children, retry }: { children: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900 sm:flex-row sm:items-center sm:justify-between">
    <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{children}</span>
    {retry && <Button variant="outline" size="sm" onClick={retry} className="w-fit"><RefreshCw className="mr-2 h-4 w-4" />Reintentar</Button>}
  </div>;
}

function ConsentView({ request }: { request: string }) {
  const consent = useClaudeConsent(request);
  const submit = useSubmitClaudeConsent();
  const [role, setRole] = useState("");
  const [categories, setCategories] = useState<string[] | null>(null);
  const data = consent.data;
  const roleOptions = data?.roles ?? [];
  const selectedRole = role || data?.selectedRole || "";
  const availableCategories = roleOptions.find(item => item.slug === selectedRole)?.categories ?? data?.categories ?? [];
  const selectedCategories = (categories ?? availableCategories).filter(c => availableCategories.includes(c));

  if (consent.isLoading) return <main className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-8" aria-label="Cargando autorización"><div className="workspace-skeleton h-8 w-2/3" /><div className="workspace-skeleton h-56 w-full" /></main>;
  if (consent.isError || !data) return <main className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-8"><header><p className="workspace-kicker">Conexión personal con Claude</p><h1 className="mt-2 text-2xl">Revisa la solicitud</h1></header><ErrorNotice retry={() => void consent.refetch()}>{SAFE_ERROR}</ErrorNotice></main>;

  const toggleCategory = (category: string, checked: boolean) =>
    setCategories(current => checked ? [...new Set([...selectedCategories, category])] : selectedCategories.filter(item => item !== category));
  const handleSubmit = (approve: boolean) => {
    if (!data || (approve && !selectedRole)) return;
    submit.mutate({ request: data.request, csrf: data.csrf, role: selectedRole, categories: approve ? selectedCategories : [], approve });
  };

  return <main className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-8">
    <header className="space-y-2">
      <p className="workspace-kicker">U-Storage Go · Autorización</p>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">¿Autorizar esta conexión?</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Tú decides si Claude puede leer la información de operación indicada. La autorización es personal, limitada y revocable.</p>
    </header>

    <Card className="border-primary/20">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg"><ExternalLink className="h-5 w-5 text-primary" />Aplicación solicitante</CardTitle>
        <CardDescription>Nombre de registro proporcionado por la aplicación; no es una verificación de Anthropic.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="break-words rounded-md bg-muted/60 px-3 py-2 font-medium">{data.application}</div>
        <div className="text-xs text-muted-foreground">Destino de retorno: <span className="break-all">{data.redirectUri}</span></div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><ShieldCheck className="h-5 w-5 text-primary" />Alcance de acceso</CardTitle>
        <CardDescription>Selecciona explícitamente el rol que se usará y revisa cada tipo de dato antes de aprobar.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <label htmlFor="claude-role" className="text-sm font-medium">Rol de acceso</label>
          {roleOptions.length ? <Select value={selectedRole} onValueChange={value => { setRole(value); setCategories(null); }}>
            <SelectTrigger id="claude-role" aria-label="Seleccionar rol"><SelectValue placeholder="Selecciona un rol" /></SelectTrigger>
            <SelectContent>{roleOptions.map(item => <SelectItem key={item.slug} value={item.slug}>{item.name}</SelectItem>)}</SelectContent>
          </Select> : <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">No hay roles disponibles para autorizar.</p>}
          <p className="text-xs text-muted-foreground">El acceso queda sujeto a los permisos vigentes de este rol. Si el rol cambia o se retira, no se amplía el alcance de esta autorización.</p>
        </div>
        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">Datos que se compartirán con Anthropic mediante Claude</legend>
          {availableCategories.length ? availableCategories.map((category, index) => {
            const id = `claude-category-${index}`;
            return <div key={category} className="flex items-start gap-3 rounded-md border p-3">
              <Checkbox id={id} checked={selectedCategories.includes(category)} onCheckedChange={checked => toggleCategory(category, checked === true)} />
              <label htmlFor={id} className="cursor-pointer text-sm leading-5">{{ customers: "Clientes registrados", leads: "Prospectos", quotes: "Cotizaciones y oportunidades", services: "Servicios", activity: "Actividad permitida" }[category] || category}</label>
            </div>;
          }) : <p className="text-sm text-muted-foreground">No se solicitan categorías de datos.</p>}
        </fieldset>
      </CardContent>
    </Card>

    <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="mb-2 flex items-center gap-2 font-semibold"><LockKeyhole className="h-4 w-4" />Solo lectura, con límites claros</h2>
      <ul className="list-disc space-y-1.5 pl-5 leading-5">
        <li>La conexión no puede cambiar datos, enviar mensajes, iniciar pagos, modificar archivos ni ejecutar flujos de trabajo.</li>
        <li>El rol seleccionado limita la información que puede leerse; no concede permisos adicionales.</li>
        <li>Cualquier acción futura requeriría una aprobación separada, específica y explícita. Esas acciones no están disponibles ahora.</li>
        <li>La información que ya se haya compartido no se puede borrar desde aquí; revocar detiene el acceso futuro.</li>
      </ul>
    </section>

    {submit.isError && <ErrorNotice>{SAFE_ERROR}</ErrorNotice>}
    <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:justify-end">
      <Button variant="outline" disabled={submit.isPending} onClick={() => handleSubmit(false)} className="sm:min-w-32"><ShieldOff className="mr-2 h-4 w-4" />No autorizar</Button>
      <Button disabled={submit.isPending || !selectedRole || !selectedCategories.length || roleOptions.length === 0} onClick={() => handleSubmit(true)} className="sm:min-w-36">
        {submit.isPending ? <><RefreshCw className="mr-2 h-4 w-4 animate-spin" />Enviando…</> : <><Check className="mr-2 h-4 w-4" />Autorizar acceso</>}
      </Button>
    </div>
  </main>;
}

export default function AdminClaudeConnections() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const locale = es ? "es-MX" : "en-US";
  const request = new URLSearchParams(window.location.search).get("request");
  const connections = useClaudeConnections();
  const revoke = useRevokeClaudeConnection();
  const [copied, setCopied] = useState(false);
  const sidebarLinks = getAdminSidebarLinks(i18n.language);

  if (request) return <ConsentView request={request} />;

  const copyUrl = async () => {
    if (!connections.data?.mcpUrl || !canCopy) return;
    try {
      await navigator.clipboard.writeText(connections.data.mcpUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { setCopied(false); }
  };
  const canCopy = !!connections.data?.ready && connections.data.environment === "production" && !!connections.data.mcpUrl;
  const activeCount = connections.data?.connections.filter(item => !item.revokedAt &&
    (!item.expiresAt || Date.parse(item.expiresAt) > Date.now())).length ?? 0;

  return <DashboardLayout links={sidebarLinks} userType="admin">
    <div className="workspace-page space-y-5 px-3 py-4 sm:px-5 sm:py-6">
      <header className="workspace-hero space-y-2">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/75">Acceso personal · Claude</p>
        <h1 className="text-2xl font-bold sm:text-3xl">Conexiones de Claude</h1>
        <p className="max-w-2xl text-sm leading-6 text-white/85">Administra qué aplicaciones pueden consultar información operativa mediante tu propio acceso. Siempre puedes revisar o revocar tus permisos.</p>
      </header>

      {connections.isLoading ? <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]"><div className="workspace-skeleton h-64" /><div className="workspace-skeleton h-64" /></div>
        : connections.isError || !connections.data ? <ErrorNotice retry={() => void connections.refetch()}>{SAFE_ERROR}</ErrorNotice> : <>
        {connections.data.error && <ErrorNotice>{connections.data.error}</ErrorNotice>}
        <section className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-primary" />Configurar conector</CardTitle>
              <CardDescription>Usa el conector personal de solo lectura. No necesitas una clave API.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${connections.data.environment === "preview" ? "border-amber-300 bg-amber-50 text-amber-950" : "bg-muted/40"}`}>
                <span className="mt-0.5"><LockKeyhole className="h-4 w-4" /></span>
                <p>{connections.data.environment === "preview"
                  ? "Este entorno es de vista previa. El enlace de conexión está deshabilitado; configura el conector desde producción."
                  : connections.data.ready
                    ? "Entorno de producción listo. Copia la dirección para agregar el conector."
                    : "La conexión todavía no está lista. Inténtalo más tarde."}</p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="min-w-0 flex-1 break-all rounded-md border bg-muted/30 px-3 py-2.5 font-mono text-xs leading-5" aria-label="Dirección MCP">
                  {connections.data.mcpUrl && connections.data.environment === "production" ? connections.data.mcpUrl : "Disponible en producción cuando esté lista"}
                </div>
                <Button onClick={copyUrl} disabled={!canCopy} variant="outline" className="shrink-0">
                  {copied ? <Check className="mr-2 h-4 w-4" /> : <Clipboard className="mr-2 h-4 w-4" />}
                  {copied ? "Copiado" : "Copiar URL"}
                </Button>
              </div>
              <div className="rounded-lg border-l-4 border-l-primary bg-muted/35 p-4">
                <h3 className="mb-2 text-sm font-semibold">Agregar en Claude</h3>
                <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-5 text-muted-foreground">
                  <li>Abre <span className="font-medium text-foreground">Claude Settings → Connectors</span>.</li>
                  <li>Selecciona <span className="font-medium text-foreground">Add custom connector</span> e ingresa la URL copiada.</li>
                  <li>La disponibilidad puede depender de tu plan y del cliente de Claude. Revisa y autoriza cada solicitud de acceso aquí.</li>
                </ol>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">Este conector es independiente de la configuración del proveedor de Clara en U-Storage Go. No se requiere API key de Anthropic.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Qué permite este acceso</CardTitle>
              <CardDescription>El alcance permanece deliberadamente acotado.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm leading-5">
              <p className="rounded-md border bg-muted/35 p-3">Solo lectura de las categorías y el contexto de rol que apruebes.</p>
              <p className="rounded-md border bg-muted/35 p-3">No puede cambiar datos, enviar mensajes, hacer pagos, alterar archivos o ejecutar flujos de trabajo.</p>
              <p className="rounded-md border bg-muted/35 p-3">Acciones futuras requerirían una aprobación exacta y separada; actualmente no están disponibles.</p>
              <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Revocar detiene el acceso futuro, pero no elimina información que ya se haya compartido con Anthropic.</p>
            </CardContent>
          </Card>
        </section>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Permisos concedidos</CardTitle>
              <CardDescription>{activeCount} {activeCount === 1 ? "conexión activa" : "conexiones activas"}{connections.hasNextPage ? " cargadas" : ""} · Tus autorizaciones, no las de otros usuarios.</CardDescription>
            </div>
            {connections.data.connections.length > 0 && <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" size="sm" className="text-destructive hover:text-destructive"><Trash2 className="mr-2 h-4 w-4" />Revocar todas</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader><AlertDialogTitle>¿Revocar todas las conexiones?</AlertDialogTitle>
                  <AlertDialogDescription>Se detendrá el acceso futuro de todas tus conexiones activas. No se pueden borrar los datos ya compartidos.</AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction disabled={revoke.isPending} onClick={() => revoke.mutate({ id: "all" })} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Revocar todas</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </CardHeader>
          <CardContent className="space-y-3">
            {revoke.isError && <ErrorNotice>{SAFE_ERROR}</ErrorNotice>}
            {connections.data.connections.length === 0 ? <div className="rounded-lg border border-dashed bg-muted/20 px-4 py-10 text-center">
              <ShieldOff className="mx-auto mb-3 h-7 w-7 text-muted-foreground" />
              <h3 className="font-semibold">Aún no hay conexiones</h3>
              <p className="mt-1 text-sm text-muted-foreground">Cuando autorices una solicitud, aquí podrás revisar su alcance y actividad.</p>
            </div> : <div className="space-y-3">
              {connections.data.connections.map(connection => {
                const revoked = !!connection.revokedAt;
                return <article key={connection.id} className={`rounded-lg border p-4 ${revoked ? "bg-muted/25 opacity-80" : "bg-card"}`}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words font-semibold">{connection.application}</h3>
                        <Badge variant={revoked ? "secondary" : "default"}>{revoked ? "Revocada"
                          : connection.expiresAt && Date.parse(connection.expiresAt) <= Date.now() ? "Vencida" : "Activa"}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">Rol: <span className="font-medium text-foreground">{connection.role}</span></p>
                      <div className="flex flex-wrap gap-1.5">{connection.categories.length
                        ? connection.categories.map(category => <Badge key={category} variant="outline" className="font-normal">{category}</Badge>)
                        : <span className="text-xs text-muted-foreground">Sin categorías registradas</span>}</div>
                    </div>
                    {!revoked && <AlertDialog>
                      <AlertDialogTrigger asChild><Button variant="outline" size="sm" disabled={revoke.isPending} className="w-fit shrink-0 text-destructive hover:text-destructive"><ShieldOff className="mr-2 h-4 w-4" />Revocar</Button></AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader><AlertDialogTitle>¿Revocar esta conexión?</AlertDialogTitle>
                          <AlertDialogDescription>Claude dejará de tener acceso futuro a través de esta autorización. Los datos previamente compartidos no se pueden borrar desde aquí.</AlertDialogDescription></AlertDialogHeader>
                        <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel>
                          <AlertDialogAction disabled={revoke.isPending} onClick={() => revoke.mutate({ id: connection.id })} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Revocar conexión</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>}
                  </div>
                  <div className="mt-4 grid gap-x-5 gap-y-2 border-t pt-3 text-xs text-muted-foreground sm:grid-cols-2">
                    <p><span className="font-medium text-foreground">Concedida:</span> {formatDate(connection.createdAt, locale)}</p>
                    <p className="flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" /><span className="font-medium text-foreground">Último acceso:</span> {formatDate(connection.lastAccessAt, locale)}</p>
                    {revoked && <p><span className="font-medium text-foreground">Revocada:</span> {formatDate(connection.revokedAt, locale)}</p>}
                  </div>
                </article>;
              })}
              {connections.hasNextPage && <Button variant="outline" disabled={connections.isFetchingNextPage}
                onClick={() => void connections.fetchNextPage()}>Ver más conexiones</Button>}
            </div>}
          </CardContent>
        </Card>
      </>}
    </div>
  </DashboardLayout>;
}
