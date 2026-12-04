/** Stable source identities. Never accept provenance fields from an upload. */
export type DossierSource = "intake" | "service_file" | "legacy_pdf" | "final_offer" | "final_offer_bound";
export type DossierProvenance = {
  operation: "upload" | "generation";
  module: "quote" | "service";
  commercialStage: string | null;
  workQueueStage: string | null;
  serviceStage: string | null;
  section: string;
  actorId: string | null;
  actorName: string | null;
  system: boolean;
  createdAt: string;
  timezone: string;
  materialOrigin: string | null;
  originRecordId: string;
  /** Absent on historical evidence; hash covers exact binary, not base64 or snapshots. */
  verifiedMime?: string;
  byteSize?: number;
  sha256?: string;
  video?: { contract: "dossier-video-v1"; codecs: string[] };
  optimization?: {
    profile: string; sourceBytes: number; sourceSha256: string;
    resultBytes: number; resultSha256: string; consent: true;
    receivedAt: string; sourceFileName: string; sourceMime: string;
    uploadContext?: { commercialStage: string | null; serviceStage: string | null; reviewVersion: number; recordedAt: string };
  };
  variants?: Record<string, { verifiedMime: string; byteSize: number; sha256: string }>;
};
export type DossierItem = {
  id: string;
  source: DossierSource;
  sourceId: string;
  fileName: string;
  mimeType: string;
  fileSize: number | null;
  createdAt: string | null;
  version: number | null;
  documentState: string | null;
  provenance: DossierProvenance | null;
  historicalActorId?: string | null;
  contentUrl: string;
  thumbnailUrl: string | null;
  /** Only validated new videos are offered inline; historical codecs stay downloadable. */
  playbackSupported?: boolean;
};
export type DossierPage = {
  items: DossierItem[];
  nextOffset: number | null;
  unavailable: string[];
  denied?: string[];
  failed?: string[];
  canUpload: boolean;
  quoteReviewVersion: number;
  videoUpload?: import("./dossierVideoPolicy").DossierVideoReadiness;
};
export const DOSSIER_SECTIONS = {
  history: { es: "Actividad e historial / Fotos y archivos", en: "Activity & history / Photos & files" },
  inventory: { es: "Inventario y adicionales", en: "Inventory & extras" },
  preview: { es: "Vista previa y envío", en: "Preview & sending" },
  summary: { es: "Todos los detalles / Resumen", en: "All details / Summary" },
} as const;
