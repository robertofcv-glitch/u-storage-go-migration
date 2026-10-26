---
name: Account identity and Movers terminology
description: Show names with emails for account relationships and use Movers consistently for moving businesses.
---

Display email alongside names when dealing with account relationships and the Organizations section, so accounts linked to Empresas and Movers are easy to distinguish.

**Why:** The user explicitly requested this because names alone do not sufficiently distinguish linked accounts.

**How to apply:** Include both identity fields in authorized relationship displays, account selectors and confirmations, including deletion pop-ups and dependency warnings as explicitly requested by the user; do not confuse a company's contact email with its members' account emails.

Deletion pop-ups must fit their contents without horizontal scrolling.

**Why:** The user reported that sideways scrolling makes the deletion pop-up awkward and explicitly requested that it fit fully.

**How to apply:** Wrap and reflow long content and actions within the dialog; preserve readable content and controls, with vertical scrolling when needed.

Use the word “Movers” more broadly across the platform.

**Why:** The user explicitly requested broader use of this term.

**How to apply:** Use Mover/Movers consistently for moving businesses while keeping client Empresas and operational personnel functions distinct.

Owner selectors for both client-company and Mover creation in Organizations must
show only non-deleted eligible accounts.

**Why:** The user repeated that deleted users were still appearing when creating
either kind of company and explicitly required only non-deleted users.

**How to apply:** Verify authoritative lifecycle evidence and stale-list behavior
for both dialogs in the actual serving request environment; never infer deletion
from names, email formatting, absent legacy roles/memberships or missing provider
links, or confuse retained lead profiles with verified account lifecycle.
