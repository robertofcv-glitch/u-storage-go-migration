import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { jsonRequest } from "@/components/admin/email-inbox/types";
import { serviceReasonText } from "@shared/serviceReadiness";
import { WHATSAPP_CLOUD_SETTINGS as api, WHATSAPP_CLOUD_TARGET, type WhatsAppCloudStatus } from "@shared/whatsappCloud";

type Status = {
  provider: string;
  metaAppId: string | null;
  metaWabaId: string | null;
  metaPhoneId: string | null;
  metaGraphVersion: string | null;
  defaultGraphVersion: string;
  schemaReady: boolean;
  identity: string;
  cloud: WhatsAppCloudStatus;
};
const idFields = ["metaAppId", "metaWabaId", "metaPhoneId"] as const;
const action = "action:communication_settings:manage";
const request = (path: string, method: string, data?: unknown) => jsonRequest<Status>(path, {
  method, ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
});
const formValues = (status: Status) => ({
  provider: status.provider, metaAppId: status.metaAppId ?? WHATSAPP_CLOUD_TARGET.metaAppId,
  metaWabaId: status.metaWabaId ?? WHATSAPP_CLOUD_TARGET.metaWabaId, metaPhoneId: status.metaPhoneId ?? WHATSAPP_CLOUD_TARGET.metaPhoneId,
  metaGraphVersion: status.metaGraphVersion ?? "",
});

export function WhatsAppCloudEvidence({ status, es }: { status: WhatsAppCloudStatus; es: boolean }) {
  const check = status.lastSuccessfulCheck;
  const unknown = es ? "No disponible" : "Unavailable";
  return <div className="space-y-2 text-sm">
    <p><strong>{es ? "Conexión" : "Connection"}: </strong>{serviceReasonText(status.connectionReason, es)}</p>
    {check && <dl className="grid gap-x-3 gap-y-1 rounded-md border p-3 sm:grid-cols-[auto_1fr]">
      <dt>{es ? "ID del número" : "Phone number ID"}</dt><dd>{check.phoneId}</dd>
      <dt>{es ? "Número confirmado" : "Confirmed number"}</dt><dd>{check.displayPhoneNumber ?? unknown}</dd>
      <dt>{es ? "Nombre mostrado" : "Display name"}</dt><dd>{check.displayName ?? unknown}</dd>
      <dt>{es ? "Estado en Meta" : "Meta number status"}</dt><dd>{check.numberStatus ?? unknown}</dd>
      <dt>{es ? "Última comprobación exitosa" : "Last successful check"}</dt>
      <dd><time dateTime={check.checkedAt}>{new Date(check.checkedAt).toLocaleString(es ? "es-MX" : "en-US")}</time></dd>
    </dl>}
    <p><strong>{es ? "Recepción" : "Receiving"}: </strong>{serviceReasonText(status.receivingReason, es)}</p>
    <p><strong>{es ? "Respuestas" : "Replies"}: </strong>{serviceReasonText(status.outboundReason, es)}</p>
  </div>;
}

export function WhatsAppCloudSettings({ es, canOpenInbox }: { es: boolean; canOpenInbox: boolean }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: [api], queryFn: () => request(api, "GET"), retry: false });
  const [form, setForm] = useState<ReturnType<typeof formValues> | null>(null);
  const [notice, setNotice] = useState("");
  const status = query.data;
  useEffect(() => { if (status) setForm(formValues(status)); }, [status]);

  const write = useMutation({
    mutationFn: ({ path, method, data }: { path: string; method: string; data?: unknown }) => request(path, method, data),
    onMutate: () => setNotice(""),
    onSuccess: (saved, command) => {
      client.setQueryData([api], saved);
      void client.invalidateQueries({ queryKey: ["/api/admin/service-readiness"] });
      void client.invalidateQueries({ queryKey: ["/api/features"] });
      if (command.path === api) setNotice(es ? "Proveedor guardado." : "Provider settings saved.");
    },
  });
  const dirty = status && form && JSON.stringify(form) !== JSON.stringify(formValues(status));
  const canSubmit = status?.schemaReady && !write.isPending;
  const labels = es ? ["ID de aplicación", "ID de cuenta de WhatsApp (WABA)", "ID del número"] :
    ["App ID", "WhatsApp business account ID (WABA)", "Phone number ID"];
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle className="text-base">WhatsApp</CardTitle>
      {canOpenInbox && <Link href="/admin/dashboard/whatsapp-inbox/legacy" className="text-sm text-primary underline">
        {es ? "Abrir bandeja WhatsApp" : "Open WhatsApp inbox"}
      </Link>}
    </CardHeader>
    <CardContent className="space-y-4">
      {query.isPending ? <p>{es ? "Cargando configuración…" : "Loading settings…"}</p>
        : !status || !form ? <div role="alert" className="space-y-2">
          <p>{es ? "No se pudo cargar WhatsApp." : "WhatsApp settings could not be loaded."}</p>
          <Button variant="outline" onClick={() => void query.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
        </div> : <>
          {!status.schemaReady && <p role="status" className="text-sm text-muted-foreground">
            {es ? "Falta instalar el esquema de WhatsApp Cloud. Los ajustes existentes de Twilio no cambian." :
              "The WhatsApp Cloud database setup is not installed. Existing Twilio settings are unchanged."}
          </p>}
          <div className="space-y-1">
            <label htmlFor="whatsapp-provider">{es ? "Proveedor" : "Provider"}</label>
            <Select value={form.provider} disabled={!canSubmit} platformAction={action}
              onValueChange={provider => setForm({ ...form, provider })}>
              <SelectTrigger id="whatsapp-provider" className="w-full sm:w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="twilio">Twilio</SelectItem>
                <SelectItem value="meta_cloud">Meta Cloud API</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {form.provider === "meta_cloud" && <>
            <p className="text-sm text-muted-foreground">
              WhatsApp Cloud API - U-Storage Go Mudanzas · {WHATSAPP_CLOUD_TARGET.displayPhoneNumber}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {idFields.map((field, index) => <label key={field} className="space-y-1">
                <span>{labels[index]}</span>
                <Input value={form[field]} inputMode="numeric" maxLength={25} disabled={!canSubmit}
                  onChange={event => setForm({ ...form, [field]: event.target.value })} />
              </label>)}
              <label className="space-y-1">
                <span>{es ? "Versión de Graph API" : "Graph API version"}</span>
                <Input value={form.metaGraphVersion} placeholder={status.defaultGraphVersion} maxLength={8} disabled={!canSubmit}
                  onChange={event => setForm({ ...form, metaGraphVersion: event.target.value })} />
              </label>
            </div>
          </>}
          <div className="flex flex-wrap gap-2">
            <Button platformAction={action} disabled={!canSubmit || !dirty} onClick={() => write.mutate({
              path: api, method: "PUT", data: { provider: form.provider,
                ...Object.fromEntries(idFields.map(field => [field, (form.provider === "twilio" ? status[field] : form[field].trim()) || null])),
                metaGraphVersion: (form.provider === "twilio" ? status.metaGraphVersion : form.metaGraphVersion.trim()) || null },
            })}>{es ? "Guardar proveedor" : "Save provider"}</Button>
            {form.provider === "meta_cloud" && <Button variant="outline" platformAction={action}
              disabled={!canSubmit || !!dirty || status.provider !== "meta_cloud"}
              onClick={() => write.mutate({ path: `${api}/check`, method: "POST" })}>
              {es ? "Comprobar conexión" : "Check connection"}
            </Button>}
          </div>
          {status.provider === "meta_cloud" && <>
            <WhatsAppCloudEvidence status={status.cloud} es={es} />
            <label className="flex items-center justify-between gap-4 rounded-md border p-3">
              <span>
                <strong>{es ? "Permitir respuestas de Meta" : "Allow Meta replies"}</strong>
                <span className="block text-sm text-muted-foreground">{es ? "Activa solo con aprobación separada del propietario." : "Enable only after separate owner approval."}</span>
              </span>
              <Switch checked={status.cloud.outboundEnabled} platformAction={action} disabled={!canSubmit || (!!dirty && !status.cloud.outboundEnabled)}
                onCheckedChange={enabled => write.mutate({ path: `${api}/outbound`, method: "PUT", data: { enabled, identity: status.identity } })} />
            </label>
          </>}
          {write.isError && <p role="alert" className="text-sm text-destructive">{write.error.message}</p>}
          {notice && <p role="status" className="text-sm">{notice}</p>}
        </>}
    </CardContent>
  </Card>;
}
