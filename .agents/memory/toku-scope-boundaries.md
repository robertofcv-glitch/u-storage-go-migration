---
name: Toku scope boundaries
description: Owner-requested product boundaries for the separate Mexico Toku integration.
---

V1 is admin-created payment links, link/payment status monitoring and payments
visible in the admin Payments section, with Toku-hosted checkout only.
The owner's real account enables card, SPEI transfer and cash; hide CoDi,
wallets and CLABE options. Keep embedded card entry disabled. Default delivery
to copying the link, with email available; hide Toku SMS/WhatsApp until
separately enabled. Preserve existing Stripe code.

**Why:** The owner narrowed the first live release to creating and monitoring
hosted payment links using the methods available on their real account.

**How to apply:** Connect to the approved quote lifecycle and its full-payment requirement rather than introducing a second confirmation process. Payment may be established by verified webhook processing or owner-approved authenticated transaction-detail and fee recovery with exact account/customer/session/amount/currency correlation. Invoice/list status or browser redirects never prove payment. Record API recovery truthfully, not as a webhook.

**Why:** The owner approved verified API recovery so missed webhooks need not leave real payments unrecorded; this does not authorize production guard installation or activation.

CFDI is foundations only: capture fiscal data, retain and display incoming billing documents, and keep issuance/cancellation/credit-note controls disabled pending Facturama setup.

**Why:** The owner said, “Leave CFDI for later but build foundations for it.”

**How to apply:** Do not treat a future feature-flag change or new credentials as permission to issue historical invoices. Apply existing fresh-launch/outbound approval rules to this production-only provider; missing Toku credentials or migration mode requires recorded dry-run intents with no provider calls or customer messages.
