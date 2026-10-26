import { getTableColumns, sql } from "drizzle-orm";
import { quoteBids, quoteInvitations } from "@shared/schema";

// Only the independently staged 0065 additions are optional. All historical
// columns remain direct column references, so required drift still fails.
// Whole-row JSON extraction never references a nonexistent optional column.
// It also preserves installed values during a partial rollout, without a
// catalog-check/query race or a cached "legacy" mode after an upgrade.
const { roundId: bidRound, bidTerms, ...bidBase } = getTableColumns(quoteBids);
const { roundId: invitationRound, deliveryEvidence, ...invitationBase } = getTableColumns(quoteInvitations);

export const quoteBidReadProjection = {
  ...bidBase,
  roundId: sql<typeof bidRound._.data | null>`to_jsonb(${quoteBids})->>'round_id'`,
  bidTerms: sql<typeof bidTerms._.data | null>`to_jsonb(${quoteBids})->'bid_terms'`,
  biddingMetadataAvailability: sql<{ roundId: boolean; bidTerms: boolean }>`
    jsonb_build_object('roundId', to_jsonb(${quoteBids}) ? 'round_id',
      'bidTerms', to_jsonb(${quoteBids}) ? 'bid_terms')`,
};

export const quoteInvitationReadProjection = {
  ...invitationBase,
  roundId: sql<typeof invitationRound._.data | null>`to_jsonb(${quoteInvitations})->>'round_id'`,
  deliveryEvidence: sql<typeof deliveryEvidence._.data | null>`to_jsonb(${quoteInvitations})->'delivery_evidence'`,
  biddingMetadataAvailability: sql<{ roundId: boolean; deliveryEvidence: boolean }>`
    jsonb_build_object('roundId', to_jsonb(${quoteInvitations}) ? 'round_id',
      'deliveryEvidence', to_jsonb(${quoteInvitations}) ? 'delivery_evidence')`,
};
