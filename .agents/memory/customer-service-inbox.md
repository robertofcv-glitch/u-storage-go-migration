---
name: Customer service inbox
description: Product intent for Gmail conversations, staff intervention and later unified support ticketing.
---

The user wants an inbox inside this platform where staff can see automated outbound emails, receive customer replies and join the same conversation as a human. The eventual goal is a unified customer-service inbox and ticketing system.

**Why:** The user explicitly described this direction while asking about Gmail and human handoff.

**How to apply:** Plan email conversations as part of the longer-term support workflow, not merely as outbound send logs.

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

The owner reports that the old Gmail connection is used only by this app, with
no other apps affected.

**Why:** The owner explicitly confirmed its sharing scope; this was a scope
check, not approval to switch the connection or activate email.

**How to apply:** Recheck development/production bindings before a change.
Preserve the old authorization and require approval of the actual switch impact.

Development and production must use **one shared inbox and ticket state**, with
filters for production-related and development-related messages and threads.
The viewing app environment must not decide a message's origin.

**Why:** The owner said the inbox should be environment-agnostic and explicitly
chose one shared inbox and ticket state.

**How to apply:** Share assignments, status, notes and takeover without splitting
Gmail threads; preserve message-source classification and separate read/send
approvals. Do not replace either environment's business database to achieve this.

Keep databases within the platform; no external databases until volume justifies
it.

**Why:** The owner explicitly required this when selecting existing support
storage rather than a new external database.

**How to apply:** Use Replit-managed storage and its supported connection/schema
flows. Do not propose or connect a separate database provider without revisiting
this requirement with the owner.

The owner confirmed the app is not published yet and has no production
database.

**Why:** The owner corrected a request for production credentials before
publication.

**How to apply:** Check current release status before requesting production
setup. Prepare prelaunch behavior without inventing production credentials;
retain a separately approved shared-storage and Gmail activation transition.

A development-only connection-switch preview is not sufficient approval.

**Why:** The owner chose to keep the current connection unchanged and asked to
make sure this works for development **and** production.

**How to apply:** Show impact for both environments before requesting an actual
switch. Shared ticket state does not authorize OAuth changes or live activation.
