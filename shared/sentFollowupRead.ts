/** Each section is evidence only when its own read succeeded. */
export const sentFollowupSections = ["finance", "readiness", "contacts", "reminders", "delivery", "provider", "toku", "email", "revisions", "confirmation"] as const;
export type SentFollowupSection = typeof sentFollowupSections[number];
export type SentSection = { status: "available"; data: any } | {
  status: "unavailable"; supportReference: string; errorClass: "setup" | "technical"; stage: string;
};
export type SentFollowupRead = {
  quoteNumber: string | null; revisionId: string | null; revisionVersion: number | null;
  offer: any; historicalUnsent: boolean; canOperate: boolean;
  customerDashboardPath: string; artifactPath: string | null;
  sections: Partial<Record<SentFollowupSection, SentSection>>;
};

/** Never substitute an empty ledger or false delivery evidence for a failed read. */
export function projectSentFollowup(read: SentFollowupRead) {
  const value = (section: SentFollowupSection) => {
    const result = read.sections[section];
    return result?.status === "available" ? result.data : undefined;
  };
  const finance = value("finance");
  return {
    ...read,
    paymentState: !finance || read.historicalUnsent && value("readiness")?.historicalPaymentEligible !== true
      ? "unknown" : finance.paymentState,
    finance: { ...finance,
      guidedVerificationReady: value("readiness")?.guidedVerificationReady === true,
      historicalPaymentEligible: value("readiness")?.historicalPaymentEligible === true,
      offer: read.offer, historicalUnsent: read.historicalUnsent,
      followups: value("contacts"), confirmation: finance ? value("confirmation") : undefined },
    ...value("delivery"), lastProviderEvidence: value("provider"),
    reminders: value("reminders"), toku: value("toku"),
    revisions: value("revisions"), emailReady: value("email") === true,
    canRecover: finance?.canVerify === true && value("toku") !== undefined,
  };
}
