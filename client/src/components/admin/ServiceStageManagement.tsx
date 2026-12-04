import { useEffect, useMemo, useState } from "react";
import { Check, GripVertical, Pencil, ShieldCheck, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SERVICE_LIFECYCLE, type ServiceLifecycleStage } from "@shared/serviceLifecycle";
import { ServiceIcon, serviceStagePresentation } from "@/components/services/ServiceJourneyPresentation";

type StagePresentation = {
  key: ServiceLifecycleStage;
  labelEs: string;
  labelEn: string;
  descriptionEs: string;
  descriptionEn: string;
  color: string;
  bgColor: string;
  isActive: boolean;
  isFinal: boolean;
};
const hasCanonicalPhaseName = (key: string) => ["preparing", "operations_preparing", "ready_for_service", "service_performed"].includes(key);

const DEFAULT_PRESENTATION: StagePresentation[] = SERVICE_LIFECYCLE.map(definition => {
  return {
    key: definition.key,
    labelEs: definition.es,
    labelEn: definition.en,
    descriptionEs: `Responsable: ${definition.owner}`,
    descriptionEn: `Owner: ${definition.owner}`,
    color: "#4e2069",
    bgColor: "#f3eef3",
    isActive: true,
    isFinal: definition.key === "service_performed" || definition.key === "cancelled",
  };
});

export function ServiceStageManagement() {
  const { i18n } = useTranslation();
  const lang = i18n.language === "es" ? "es" : "en";
  const [stages, setStages] = useState<StagePresentation[]>(() => {
    try {
      const saved = window.localStorage.getItem("admin-service-stage-presentation");
      const parsed = saved ? JSON.parse(saved) : [];
      // Stored presentation is untrusted and cannot omit canonical stages or
      // override terminal semantics. Retain cosmetic edits for known keys.
      const restored = DEFAULT_PRESENTATION.map(stage => {
        const old = Array.isArray(parsed) ? parsed.find(item => item?.key === stage.key) : undefined;
        if (!old) return stage;
        return { ...stage, ...Object.fromEntries(
          ["labelEs", "labelEn", "descriptionEs", "descriptionEn", "color", "bgColor"]
            .filter(key => typeof old[key] === "string" && !(hasCanonicalPhaseName(stage.key) && ["labelEs", "labelEn"].includes(key))).map(key => [key, old[key]])),
        };
      });
      // Cosmetic order may persist; the canonical contract is never read from
      // this storage. New stages are appended if an old layout omitted them.
      const order = Array.isArray(parsed) ? parsed.map(item => item?.key) : [];
      return restored.sort((a, b) =>
        (order.includes(a.key) ? order.indexOf(a.key) : order.length + DEFAULT_PRESENTATION.findIndex(stage => stage.key === a.key))
        - (order.includes(b.key) ? order.indexOf(b.key) : order.length + DEFAULT_PRESENTATION.findIndex(stage => stage.key === b.key)));
    } catch {
      return DEFAULT_PRESENTATION;
    }
  });
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [editing, setEditing] = useState<StagePresentation | null>(null);
  const [draft, setDraft] = useState<StagePresentation | null>(null);
  useEffect(() => {
    try { window.localStorage.setItem("admin-service-stage-presentation", JSON.stringify(stages)); } catch { /* storage is optional */ }
  }, [stages]);

  const protectedKeys = useMemo(() => new Set(SERVICE_LIFECYCLE.map(stage => stage.key)), []);

  const openEdit = (stage: StagePresentation) => {
    setEditing(stage);
    setDraft({ ...stage });
  };

  const saveEdit = () => {
    if (!draft) return;
    setStages((current) => current.map((stage) => stage.key === draft.key ? draft : stage));
    setEditing(null);
    setDraft(null);
  };

  const handleDrop = (event: React.DragEvent, dropIndex: number) => {
    event.preventDefault();
    if (draggedIndex == null || draggedIndex === dropIndex) {
      setDraggedIndex(null);
      setDragOverIndex(null);
      return;
    }
    setStages((current) => {
      const next = [...current];
      const [moved] = next.splice(draggedIndex, 1);
      next.splice(dropIndex, 0, moved);
      return next;
    });
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-[#24152e]" data-testid="text-service-stages-title">
            {lang === "es" ? "Etapas del flujo de servicios" : "Service workflow stages"}
          </h2>
          <p className="text-muted-foreground">
            {lang === "es" ? "Administra la presentación del flujo operativo sin cambiar sus reglas." : "Manage the operational flow presentation without changing its rules."}
          </p>
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-xl border border-[#4e2069]/15 bg-[#f7f1f8] p-3 text-sm text-[#51445a]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{lang === "es"
          ? "Las claves y las transiciones están protegidas. Puedes reordenar y editar la presentación, pero no crear, eliminar ni cambiar la lógica de una etapa."
          : "Keys and transitions are protected. You can reorder and edit presentation, but cannot create, delete, or change stage logic."}</span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GripVertical className="h-5 w-5 text-muted-foreground" />
            {lang === "es" ? "Orden del flujo operativo" : "Operational flow order"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {stages.map((stage, index) => (
              <div
                key={stage.key}
                draggable
                onDragStart={() => setDraggedIndex(index)}
                onDragOver={(event) => { event.preventDefault(); setDragOverIndex(index); }}
                onDragLeave={() => setDragOverIndex(null)}
                onDragEnd={() => { setDraggedIndex(null); setDragOverIndex(null); }}
                onDrop={(event) => handleDrop(event, index)}
                className={`flex min-w-0 flex-wrap items-center gap-3 rounded-xl border bg-[#fffdfa] p-3 transition-all ${draggedIndex === index ? "scale-95 opacity-50" : dragOverIndex === index ? "border-primary border-2 bg-primary/5" : "hover:bg-accent/50"}`}
                data-testid={`service-stage-row-${stage.key}`}
              >
                <div className="cursor-grab rounded p-1 hover:bg-accent active:cursor-grabbing" data-testid={`service-stage-drag-${stage.key}`}>
                  <GripVertical className="h-5 w-5 text-muted-foreground" />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <ServiceIcon icon={serviceStagePresentation(stage.key).icon} />
                  <span className="rounded px-2 py-1 text-sm font-medium" style={{ backgroundColor: stage.bgColor, color: stage.color }}>{index + 1}</span>
                </div>
                <div className="min-w-[min(100%,10rem)] flex-1 break-words">
                  <div className="font-medium">{lang === "es" ? stage.labelEs : stage.labelEn}</div>
                  <div className="text-sm text-muted-foreground">
                    <code className="rounded bg-muted px-1">{stage.key}</code> · {lang === "es" ? stage.descriptionEs : stage.descriptionEn}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {stage.isFinal && <span className="rounded bg-green-100 px-2 py-1 text-xs text-green-800">{lang === "es" ? "Final" : "Final"}</span>}
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">{stage.isActive ? <Check className="h-4 w-4 text-green-600" /> : <X className="h-4 w-4 text-red-600" />}{stage.isActive ? (lang === "es" ? "Activa" : "Active") : (lang === "es" ? "Inactiva" : "Inactive")}</span>
                </div>
                <Button aria-label={`${lang === "es" ? "Editar" : "Edit"} ${lang === "es" ? stage.labelEs : stage.labelEn}`} variant="ghost" size="icon" onClick={() => openEdit(stage)} data-testid={`service-stage-edit-${stage.key}`}>
                  <Pencil className="h-4 w-4" />
                </Button>
                {!protectedKeys.has(stage.key) && <Badge variant="outline">{lang === "es" ? "Personalizada" : "Custom"}</Badge>}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(open) => { if (!open) { setEditing(null); setDraft(null); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{lang === "es" ? "Editar presentación de etapa" : "Edit stage presentation"}</DialogTitle></DialogHeader>
          {draft && <div className="space-y-4">
            <div className="rounded-lg border bg-muted/50 p-3 text-sm">
              <span className="text-muted-foreground">{lang === "es" ? "Clave protegida" : "Protected key"}: </span><code>{draft.key}</code>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>{lang === "es" ? "Nombre (Español)" : "Name (Spanish)"}</Label><Input value={draft.labelEs} readOnly={hasCanonicalPhaseName(draft.key)} onChange={(e) => setDraft({ ...draft, labelEs: e.target.value })} /></div>
              <div><Label>{lang === "es" ? "Nombre (Inglés)" : "Name (English)"}</Label><Input value={draft.labelEn} readOnly={hasCanonicalPhaseName(draft.key)} onChange={(e) => setDraft({ ...draft, labelEn: e.target.value })} /></div>
            </div>
            {hasCanonicalPhaseName(draft.key) && <p className="text-sm text-muted-foreground">{lang === "es" ? "Estas fases conservan el mismo nombre en todos los espacios del servicio." : "These phases keep the same name across all service workspaces."}</p>}
            <div><Label>{lang === "es" ? "Descripción (Español)" : "Description (Spanish)"}</Label><Input value={draft.descriptionEs} onChange={(e) => setDraft({ ...draft, descriptionEs: e.target.value })} /></div>
            <div><Label>{lang === "es" ? "Descripción (Inglés)" : "Description (English)"}</Label><Input value={draft.descriptionEn} onChange={(e) => setDraft({ ...draft, descriptionEn: e.target.value })} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>{lang === "es" ? "Color del texto" : "Text color"}</Label><Input type="color" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} className="h-10 w-16 p-1" /></div>
              <div><Label>{lang === "es" ? "Color de fondo" : "Background color"}</Label><Input type="color" value={draft.bgColor} onChange={(e) => setDraft({ ...draft, bgColor: e.target.value })} className="h-10 w-16 p-1" /></div>
            </div>
            <p className="text-sm text-muted-foreground">{lang === "es" ? "La disponibilidad de comandos y las etapas finales están protegidas por reglas del servidor." : "Command availability and terminal stages are protected by server rules."}</p>
          </div>}
          <DialogFooter><Button variant="outline" onClick={() => { setEditing(null); setDraft(null); }}>{lang === "es" ? "Cancelar" : "Cancel"}</Button><Button onClick={saveEdit}>{lang === "es" ? "Guardar" : "Save"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}