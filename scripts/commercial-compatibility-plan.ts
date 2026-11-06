/**
 * Reviewed, ordered DEVELOPMENT schema repair inputs. This is a manifest, not
 * a migration runner. Never wire it into startup, requests, deploy or post-merge.
 * The executable rehearsal is restricted to marker-verified disposable tests.
 * Managed production schema changes remain owned by Publish.
 */
export const commercialCompatibilityMigrations = [
  "0017_quote_commercial_foundation.sql",
  "0018_reviewed_final_offers.sql",
  "0020_quote_finance.sql",
  "0021_toku_payments.sql",
  "0023_quote_additional_charges.sql",
  "0028_final_offer_payment_binding.sql",
  "0029_sent_quote_followup.sql",
  "0062_service_execution.sql",
  "0063_commercial_outcomes.sql",
  "0064_unresolved_quote_intake.sql",
  "0072_review_entry_ownership.sql",
  "0075_assisted_initial_owner.sql",
  "0076_current_platform_role_authority.sql",
  "0077_current_platform_role_guards.sql",
] as const;
