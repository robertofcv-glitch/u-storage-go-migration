import { documentExpiry } from "@shared/partnerDocuments";

export type HandlingMode = "private" | "review";
export type DocumentScope = "company" | "vehicle" | "personnel";

export interface DocumentType {
  id: string;
  key: string;
  nameEs: string;
  nameEn: string;
  descriptionEs: string | null;
  descriptionEn: string | null;
  isRequired: boolean;
  isActive: boolean;
  sortOrder: number;
  scope: DocumentScope;
  handlingMode: HandlingMode;
  requiresExpiry: boolean;
  archivedAt?: string | null;
}

export interface PartnerDocument {
  id: string;
  moverProfileId?: string;
  documentTypeId: string;
  vehicleId?: string | null;
  crewId?: string | null;
  fileName: string;
  fileType: string | null;
  fileSize: number | null;
  status: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt?: string;
  uploadedAt?: string;
  uploadedBy?: string | null;
  expiresOn?: string | null;
  handlingMode?: HandlingMode;
  scope?: DocumentScope;
  isCurrent?: boolean;
  documentType?: DocumentType;
  companyName?: string;
  companyLifecycle?: string | null;
  vehicleName?: string | null;
  crewName?: string | null;
  reviewerName?: string | null;
}

export interface DocumentHistoryEvent {
  id: string;
  documentId: string;
  actorId?: string | null;
  actorName?: string | null;
  actor?: string | null;
  action: string;
  note?: string | null;
  createdAt: string;
}

export const expiredState = (expiresOn?: string | null) => {
  const state = documentExpiry(expiresOn);
  return state === "current" ? "valid" : state;
};

export const localizedTypeName = (type: DocumentType | undefined, es: boolean) =>
  type ? (es ? type.nameEs : type.nameEn) : "Document";
