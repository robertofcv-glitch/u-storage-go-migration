import { SharedDossier } from "@/components/quote/SharedDossier";

type Lang = "es" | "en";

export type ServiceEvidenceReviewProps = {
  serviceId: string;
  quoteId: string;
  accessKey: string;
  lang: Lang;
  active?: boolean;
  onOpenHistory: () => void;
};

/**
 * Compact, read-only evidence review for a service dossier. The full authorized
 * Activity & history view remains the source for broader history exploration.
 */
export function ServiceEvidenceReview({
  serviceId,
  quoteId,
  accessKey,
  lang,
  active = true,
  onOpenHistory,
}: ServiceEvidenceReviewProps) {
  return (
    <SharedDossier
      serviceId={serviceId}
      quoteId={quoteId}
      accessKey={accessKey}
      lang={lang}
      active={active}
      section="history"
      compact
      readOnly
      onOpenHistory={onOpenHistory}
    />
  );
}

export default ServiceEvidenceReview;
