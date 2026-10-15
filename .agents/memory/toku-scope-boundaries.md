---
name: Toku scope boundaries
description: Owner-requested product boundaries for the separate Mexico Toku integration.
---

Provide both admin-created payment links and branded checkout screens, with admin payment analytics, transactions and full/partial refund workflows. Offer all payment methods available through the organization's Toku Mexico configuration. Preserve existing Stripe code.

**Why:** The owner explicitly requested links and checkout screens, payment administration/analytics, and “All available by toku,” without replacing Stripe.

**How to apply:** Connect to the approved quote lifecycle and its full-payment requirement rather than introducing a second confirmation process. Paid status must come from verified webhook processing, not browser redirects. Reconciliation must respect that authority rather than silently substitute list responses for payment events.

CFDI is foundations only: capture fiscal data, retain and display incoming billing documents, and keep issuance/cancellation/credit-note controls disabled pending Facturama setup.

**Why:** The owner said, “Leave CFDI for later but build foundations for it.”

**How to apply:** Do not treat a future feature-flag change or new credentials as permission to issue historical invoices. Apply existing fresh-launch/outbound approval rules to this production-only provider; missing Toku credentials or migration mode requires recorded dry-run intents with no provider calls or customer messages.
