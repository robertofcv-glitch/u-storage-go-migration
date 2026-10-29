import { z } from "zod";

const reason = z.string().trim().min(1).max(2000);
const links = {
  serviceId: z.string().min(1).max(100).nullable(),
  vehicleId: z.string().min(1).max(100).nullable(),
  personnelId: z.string().min(1).max(100).nullable(),
};
export const incidentInput = z.object({
  expectedCompanyId: z.string().min(1), title: z.string().trim().min(1).max(160),
  reason, assigneeId: z.string().min(1).max(100).nullable(), ...links,
}).strict();
export const incidentUpdate = incidentInput.extend({
  expectedVersion: z.number().int().positive(),
  status: z.enum(["open", "in_progress", "resolved"]),
}).strict();
export type QualityEvent = {
  id: string; source: string; sourceId: string; action: string; actorId: string | null; actorName?: string | null;
  recordedAt: string; reason: string | null; href: string;
  version?: number;
  incidentState?: {
    title: string; status: "open" | "in_progress" | "resolved"; assigneeId: string | null;
    serviceId: string | null; vehicleId: string | null; personnelId: string | null;
  };
};
export type QualityIncident = z.infer<typeof incidentInput> & {
  id: string; companyId: string; version: number; status: "open" | "in_progress" | "resolved";
  createdAt: string; updatedAt: string; history: QualityEvent[];
};
export type MoverQualityView = {
  companyId: string; canWrite: boolean; incidentsAvailable: boolean;
  incidents: QualityIncident[];
  assignees: { id: string; fullName: string | null }[];
  resources: { services: { id: string }[]; vehicles: { id: string; name: string | null }[]; personnel: { id: string; name: string | null }[] };
  indicators: { key: string; numerator: number | null; denominator: number; definition: string; coverage: string }[];
  window: { from: string; to: string; basis: string };
  activity: QualityEvent[]; sources: { source: string; available: boolean }[];
};
