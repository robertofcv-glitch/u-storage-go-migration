export const CONTEST_ZONE = "America/Mexico_City";
export const CONTEST_ADMIN_PERMISSION = "action:contests:manage";
export const DEFAULT_CONTEST_INTRO = "¡Seguimos avanzando en el Reto de Cierre de Año! Como parte del reto, compartiremos cómo vamos contra la meta conjunta, qué sucursales van a la cabeza y cómo se mueve el ranking. Cada lead bien registrado y cada mudanza que cuenta nos acercan a activar los premios y alcanzar la meta ampliada. Revisa esta foto del ranking, celebra los avances de tu equipo y sigue sumando para cerrar el año con todo.";
export function isAnzuresOnlyParticipant(email?: string | null, name?: string | null): boolean {
  const key = email?.trim().toLowerCase().replace("@u-ustorage.", "@u-storage.").replace(/^subgerente\./, "subgerente");
  const normalizedName = name?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
  return key === "subgerentemarianoescobedo@u-storage.com.mx" || normalizedName === "pablo cardenas";
}
export type ContestId = "branches" | "call_center";
export type ContestSettings = {
  startDate: string | null; endDate: string | null;
  minLeads: number | null; minPoints: number | null;
  prize: number; stretchPrize: number; goal: number; stretchGoal: number;
  ownerId?: string;
  individualPrize?: number | null;
  branchCatalog?: import("./contestBranches").ContestBranch[];
};
export type Contest = { id: ContestId; name: string; settings: ContestSettings; version: number };
export type Participant = {
  id: string; contestId: ContestId; userId: string | null; email: string; name: string;
  teamKey: string; teamName: string; kind: "competitor" | "manager" | "unassigned" | "admin";
  matchStatus: string; multipleConfirmedBy?: string | null;
};
export type ContestLeadInput = {
  id: string; reference: string; generatorId: string | null; generatorName: string;
  submittedAt: string | null; programmedAt: string | null; stage: string;
  inventory: boolean; phone: string | null; email: string | null;
  programmedDates?: string[];
};
export type ContestDetail = {
  id: string; reference: string; generatorId: string | null; generatorName: string;
  submittedAt: string | null; programmedAt: string | null; stage: string; inventory: boolean;
  contestId: ContestId | null; teamKey: string | null; participant: string;
  lead: boolean; point: boolean; reason: string; reasonEn: string;
};
export type Standing = {
  teamKey: string; name: string; userIds: string[]; leads: number; points: number; conversion: number;
  rank: number; eligible: boolean; eligibilityPending: boolean; missingLeads: number; missingPoints: number;
  change: number | null; winner: boolean;
  pending?: boolean;
};
export type ContestData = {
  asOf: string; capturedAt: string; evidenceMode: string;
  contests: Array<Contest & { datesPending: boolean; effectiveStart: string; effectiveEnd: string; rows: Standing[] }>;
  goal: { moves: number; target: number; stretch: number; level: "inactive" | "base" | "stretch"; daysLeft: number };
  details: ContestDetail[]; general: Standing[]; participants: Participant[];
  individuals?: IndividualStanding[];
  individualCoverage?: "frozen" | "derived" | "unavailable";
};
export type IndividualStanding = Standing & { tag: string; contestId: ContestId };
export type ContestMessage = {
  recipientId: string; email: string; name: string; cc: string[]; subject: string; text: string; html: string;
};
export type ContestEmailPreview = {
  previewToken: string; expiresAt: string; messages: ContestMessage[];
  readiness: { ready: boolean; reason: string | null };
  contentRevision: string; subject: string; intro: string;
  testApproved: boolean; testDefaultEmail: string | null;
};
export type ContestView = {
  initialized: boolean; schemaReady: boolean; canManage: boolean; canInitialize: boolean; viewerId: string;
  report: ContestData | null; snapshots: Array<{ id: string; label: string; cutAt: string; capturedAt: string; isFinal: boolean }>;
  selectedSnapshotId: string | null; unmatched: Participant[]; unassigned: Array<{ userId: string; name: string; email: string }>;
};
export const DEFAULT_CONTESTS: Contest[] = [
  { id: "branches", name: "Sucursales piloto", version: 1, settings: {
    startDate: "2026-11-24", endDate: "2026-12-24", minLeads: 5, minPoints: 5,
    prize: 3000, stretchPrize: 4500, goal: 40, stretchGoal: 60,
  } },
  { id: "call_center", name: "Call center", version: 1, settings: {
    startDate: null, endDate: null, minLeads: null, minPoints: null,
    prize: 1500, stretchPrize: 2250, goal: 40, stretchGoal: 60,
  } },
];
