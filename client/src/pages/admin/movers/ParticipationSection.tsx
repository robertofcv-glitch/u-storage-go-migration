import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requestJson } from "./api";
import type { DetailResponse, Participation, Partner } from "./types";

export function ParticipationSection({ partner, id, scope }: { partner: Partner; id: string; scope: string }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const [draft, setDraft] = useState<(Participation & { isInternal: boolean }) | null>(null);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const active = useRef({ id, scope });
  active.current = { id, scope };
  const saveController = useRef<AbortController | null>(null);
  const client = useQueryClient();
  useEffect(() => {
    active.current = { id, scope };
    setNotice("");
    return () => {
      active.current = { id: "", scope: "retired" };
      saveController.current?.abort();
      saveController.current = null;
    };
  }, [id, scope]);
  useEffect(() => {
    setDraft({ ...partner.participation, isInternal: partner.isInternal });
    setConflict(false);
  }, [partner.id, partner.participation.version, partner.isInternal, scope]);
  const mutation = useMutation({
    mutationFn: async (value: Participation & { isInternal: boolean }) => {
      const controller = new AbortController();
      saveController.current?.abort();
      saveController.current = controller;
      const payload = {
        enabled: value.enabled,
        directAllocation: value.directAllocation,
        bidding: value.bidding,
        isInternal: value.isInternal,
        version: value.version,
      };
      return requestJson<Partner>(`/api/admin/operations/partners/${encodeURIComponent(id)}/participation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    },
    onSuccess: (updated) => {
      if (active.current.id !== id || active.current.scope !== scope) return;
      const detailKey = [`/api/admin/operations/partners/${encodeURIComponent(id)}`, scope] as const;
      client.setQueryData<DetailResponse>(detailKey, (old) => old ? {
        ...old,
        partner: {
          ...old.partner, ...updated, lifecycle: old.partner.lifecycle,
          lifecycleLabel: old.partner.lifecycleLabel, stageChangedAt: old.partner.stageChangedAt,
          reviewOwner: old.partner.reviewOwner, lastReviewedBy: old.partner.lastReviewedBy,
          lastReviewedAt: old.partner.lastReviewedAt, readiness: old.partner.readiness,
        },
      } : old);
      client.setQueryData(["/api/admin/operations/partners", scope], (old: any) => old ? {
        ...old,
        partners: old.partners.map((p: Partner) => p.id === updated.id ? {
          ...p, ...updated, lifecycle: p.lifecycle, lifecycleLabel: p.lifecycleLabel,
          stageChangedAt: p.stageChangedAt, reviewOwner: p.reviewOwner,
          lastReviewedBy: p.lastReviewedBy, lastReviewedAt: p.lastReviewedAt, readiness: p.readiness,
        } : p),
      } : old);
      void client.invalidateQueries({ queryKey: [`/api/admin/operations/partners/${encodeURIComponent(id)}/readiness`, scope] });
      void client.invalidateQueries({ predicate: q => typeof q.queryKey[0] === "string"
        && (q.queryKey[0].startsWith("partner-") || q.queryKey[0] === "mover-work"
          || q.queryKey[0] === `/api/admin/operations/partners/${encodeURIComponent(id)}/work`) });
      setDraft({ ...updated.participation, isInternal: updated.isInternal });
      setConflict(false);
      setNotice(es ? "Configuración guardada." : "Configuration saved.");
    },
    onError: (error: Error) => {
      if (active.current.id !== id || active.current.scope !== scope || error.name === "AbortError") return;
      const stale = error.message.includes("409");
      setConflict(stale);
      setNotice(stale
        ? (es ? "Otro administrador cambió estos ajustes. Recarga antes de guardar." : "Another administrator changed these settings. Reload before saving.")
        : (es ? "No se pudo guardar." : "Could not save."));
    },
  });
  if (!draft) return <div className="workspace-skeleton h-52" />;
  const dirty = draft.enabled !== partner.participation.enabled
    || draft.directAllocation !== partner.participation.directAllocation
    || draft.bidding !== partner.participation.bidding
    || draft.isInternal !== partner.isInternal;
  const options = [
    ["enabled", es ? "Elegible para nuevas oportunidades" : "Eligible for new opportunities"],
    ["directAllocation", es ? "Asignación directa" : "Direct allocation"],
    ["bidding", es ? "Ofertas competitivas" : "Competitive bidding"],
    ["isInternal", es ? "Flota interna" : "Internal fleet"],
  ] as const;
  return <Card>
    <CardHeader><CardTitle>{es ? "Participación en nuevas oportunidades" : "New sourcing participation"}</CardTitle></CardHeader>
    <CardContent>
      {partner.participationAvailable === false && <p className="mb-3 rounded-lg border bg-muted p-3 text-sm text-muted-foreground">{es ? "La configuración opcional de participación no está disponible." : "Optional participation configuration is unavailable."}</p>}
      <p className="mb-3 text-sm text-muted-foreground">{es ? "Estos ajustes solo aplican a nuevas oportunidades; los compromisos existentes permanecen intactos." : "These settings only affect new sourcing. Existing bids, assignments and services remain intact."}</p>
      {options.map(([key, label]) => <label key={key} className="flex min-h-12 items-center justify-between gap-4 border-t py-3 text-sm">
        <span>{label}</span>
        <Switch aria-label={label} checked={draft[key]} disabled={partner.participationAvailable === false || mutation.isPending} onCheckedChange={(checked) => { setNotice(""); setDraft((current) => current ? { ...current, [key]: checked } : current); }} />
      </label>)}
      <div className="mt-4 flex items-center justify-between gap-3">
        <span role={notice ? (conflict ? "alert" : "status") : undefined} className="text-xs text-muted-foreground">{notice}</span>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!dirty || mutation.isPending} onClick={() => { setDraft({ ...partner.participation, isInternal: partner.isInternal }); setNotice(""); }}>{es ? "Descartar" : "Discard"}</Button>
          <Button disabled={(!dirty && partner.participation.reviewed) || partner.participationAvailable === false || conflict || mutation.isPending} onClick={() => mutation.mutate({ ...draft, version: partner.participation.version })}>{mutation.isPending ? (es ? "Guardando…" : "Saving…") : (es ? "Guardar configuración" : "Save configuration")}</Button>
        </div>
      </div>
      {conflict && <Button variant="link" className="mt-2 h-auto p-0" onClick={() => window.location.reload()}>{es ? "Recargar registro" : "Reload record"}</Button>}
    </CardContent>
  </Card>;
}
