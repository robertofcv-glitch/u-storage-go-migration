---
name: Customer service inbox
description: Product intent for Gmail conversations, staff intervention and later unified support ticketing.
---

The user wants an inbox inside this platform where staff can see automated outbound emails, receive customer replies and join the same conversation as a human. The eventual goal is a unified customer-service inbox and ticketing system.

**Why:** The user explicitly described this direction while asking about Gmail and human handoff.

**How to apply:** Plan email conversations as part of the longer-term support workflow, not merely as outbound send logs.

The first unified inbox is email-only and operationally separate from template
and trigger management. The owner now requests the embedded quote panel in
Actividad e historial, using the same unified inbox implementation filtered
customer-wide, with live threads, replies and new communications. Service-panel
embedding remains separate scope.
Customer-wide history and quote/service subsets are different scopes; service
relationships may cover several quotes. Linking never grants customer account
authority or permission to merge identities.

**Why:** The owner explicitly set this V1 boundary to reuse the existing
production-only inbox without activating WhatsApp or importing unrelated history.

**How to apply:** Require explicit, permission-checked relationships rather than
display-name, email/phone or company-membership guesses. Preserve provider thread
identities, unmatched contacts and distinct customer/context scopes.

Quote activity must also allow admins to log commercial/customer-service
activities such as outreach, messages, calls, failed calls and requote requests.
Customer-wide digital conversations may concern another quote and must not be
presented as proven communications about the current quote.

**Why:** The owner explicitly wants offline activity capture and the functional
unified inbox together, initially scoped to the user because quote attribution
is uncertain. Shared inbox improvements must appear in the embedded view too.

**How to apply:** Reuse shared inbox components and server-enforced customer
scope, preserve existing read/send authority and production-only operation, and
keep manual quote activity distinct from provider-confirmed digital messages.

Scoped composition uses the customer's current canonical contact address, not
a union of old quote snapshots, thread participants or historical recipients.
An explicit thread link retains readable history after a contact change; it
does not authorize a new send to an obsolete address.

**Why:** Customer-wide conversations may involve other quotes, and historical
addresses are not proof of current recipient authority.

**How to apply:** Additional recipient addresses need an explicit customer
authorization source. Do not broaden scoped composition by mining old messages.

The user wants a pre-quote confirmation email and a corresponding WhatsApp
message housed under Communications Hub → Automated Communications. WhatsApp
is not set up yet.

**Why:** The owner requested confirmation of the pre-quote, with WhatsApp prepared
alongside email rather than treated as an already connected channel.

**How to apply:** Distinguish acknowledgement from a final commercial offer,
move confirmation or reservation. Keep the WhatsApp message visible as a draft
until its setup and approvals are complete; preserve existing outbound gates.

Use a new dedicated Google Workspace user mailbox and switch this app away from the old Gmail account. Do not reuse the old mailbox or plan a Google Group-backed inbox.

**Why:** The user explicitly required a new account replacing the old one and then chose a dedicated Google Workspace mailbox.

**How to apply:** Keep old-account queues/history out of the fresh inbox, and review shared-connection impact before switching. This requirement does not authorize deleting the old mailbox or disrupting the original site's delivery.

The owner confirmed the new licensed, Gmail-enabled Workspace user mailbox is
`hola-go@u-storagelogistics.com`, with sender display name **U-Storage Go**.

**Why:** The owner supplied the mailbox and corrected the display name; mailbox
selection is not approval to switch a shared connection or activate services.

**How to apply:** Use the primary mailbox address for both From and Reply-To.
Obtain separate impact, OAuth, intake and controlled-send approvals.

Use `hola-go@u-storagelogistics.com` for all communications configured here
unless the owner explicitly indicates otherwise.

**Why:** The owner explicitly extended the mailbox rule to all configured
communications, not just support replies.

**How to apply:** Treat this as the default communications identity. Preserve
explicit exceptions and independent provider controls; this instruction does
not authorize connection changes, synchronization or sending.

The owner reports that the old Gmail connection is used only by this app, with
no other apps affected.

**Why:** The owner explicitly confirmed its sharing scope; this was a scope
check, not approval to switch the connection or activate email.

**How to apply:** Recheck development/production bindings before a change.
Preserve the old authorization and require approval of the actual switch impact.

The inbox is required only in production. The owner dropped the requirement to
mirror inbox state between development and production.

**Why:** The owner explicitly removed cross-environment mirroring to simplify
native production setup.

**How to apply:** Use the existing Replit-managed production database locally.
Keep preview inactive; do not request a remote production connection or a
restricted remote role just to make preview mirror the inbox. Preserve existing
records, source classification and independent mailbox/read/send approvals.

Keep databases within the platform; no external databases until volume justifies
it.

**Why:** The owner explicitly required this when selecting existing support
storage rather than a new external database.

**How to apply:** Use Replit-managed storage and its supported connection/schema
flows. Do not propose or connect a separate database provider without revisiting
this requirement with the owner.

The owner confirmed the app is published with a Replit production database and
approved a storage-only repair using that existing managed production target.

**Why:** The owner confirmed publication and explicitly approved the reviewed
storage-only repair after the production read-only inspection.

**How to apply:** Keep both business databases and migration protections
unchanged. Do not use the prelaunch development store as a live workaround.
Storage approval includes secure support binding and a narrow support writer,
not publishing, changing Gmail bindings, approving a historical cutoff,
reading messages or sending. Those require their own approvals.

Production-only storage does not authorize a Gmail connection switch or intake.

**Why:** The scope reduction concerns storage mirroring, not mailbox activation.

**How to apply:** Review the affected production binding before any change;
retain separate bounded read and controlled-send approvals.
