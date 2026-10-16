export type DeletionKind = "quotes" | "users" | "companies";
export type DeletionPreview = {
  kind: DeletionKind;
  id: string;
  label: string;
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
};
