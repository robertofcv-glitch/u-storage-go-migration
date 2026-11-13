import { resolveLocalTime } from "./cityTime";
import { approvedReviewContract } from "./reviewPreparation";

type Review = {
  checklist?: Record<string, boolean>;
  guidedPriceEvidence?: { id?: string | null; amount?: string | null; currency?: string | null; appointmentInstant?: string | null } | null;
  preparationDraft?: Record<string, unknown> | null;
};

/** The API has already checked fingerprints, calculation and sourcing bindings. */
export function savedPriceAgreement(review?: Review) {
  const draft = review?.preparationDraft;
  const evidence = review?.guidedPriceEvidence;
  let appointment: string | undefined;
  try {
    if (draft?.agreedServiceStart && draft.serviceTimezone)
      appointment = resolveLocalTime(String(draft.agreedServiceStart), String(draft.serviceTimezone),
        draft.serviceDisambiguation as "earlier" | "later" | undefined || undefined).toISOString();
  } catch { /* An unresolved saved appointment cannot authorize the agreement. */ }
  return !!evidence?.id && evidence.amount === draft?.amount && evidence.currency === draft?.currency &&
    !!appointment && evidence.appointmentInstant === appointment;
}

export function savedReviewCompletion(review?: Review) {
  return {
    contact: !!review?.checklist?.contact,
    route: !!review?.checklist?.route,
    inventory: !!review?.checklist?.inventory && !!review?.checklist?.scope,
    estimate: !!review?.checklist?.pricing,
    price: savedPriceAgreement(review) && approvedReviewContract(review?.preparationDraft),
  };
}

export function manualAssignmentComplete(data?: {
  route?: string | null; ready?: boolean; reviewConfirmation?: unknown; blocker?: unknown;
}) {
  return data?.route === "manual" && data.ready === true && !!data.reviewConfirmation && !data.blocker;
}

export function acceptedAssignmentComplete(data?: {
  route?: string | null; issue?: string | null;
  current?: { status?: string; issue?: string | null } | null;
}) {
  return data?.route !== "manual" && data?.current?.status === "accepted" && !data.issue && !data.current.issue;
}

export function sentReviewOffer(offers?: Array<{
  supersededAt?: string | null; acceptedAt?: string | null; deliveryState?: string | null; sentAt?: string | null;
}>) {
  return offers?.find(offer => !offer.supersededAt && (!!offer.acceptedAt ||
    ["accepted", "accepted_by_provider", "sent"].includes(String(offer.deliveryState || "").toLowerCase())));
}
