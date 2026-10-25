export type DeletionKind = "quotes" | "users" | "companies";
export type DeletionDependency = {
  key: string;
  disposition: "block" | "delete" | "unlink" | "retain";
  label: { es: string; en: string };
  reason: { es: string; en: string };
  count?: number;
  records: Array<{ id: string; label: string; labelEs?: string; href?: string }>;
};
export type DeletionPreview = {
  kind: DeletionKind;
  id: string;
  label: string;
  account?: { fullName?: string | null; firstName?: string | null; lastName?: string | null; email?: string | null };
  canDelete: boolean;
  blockers: Array<{ code: string; count?: number; table?: string }>;
  linkedQuotes: Array<{ id: string; reference: string; href: string }>;
  linkedCompanies: Array<{ id: string; name: string; href: string }>;
  affected: Array<{ table: string; count: number; action: "delete" | "unlink" }>;
  retainedAudit: boolean;
  removesSignInAccount: boolean;
  recovery: boolean;
  confirmationText: string;
  previewToken: string;
  dependencies?: DeletionDependency[];
  businessClassification?: string;
};
