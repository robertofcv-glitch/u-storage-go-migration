---
name: Company owner eligibility
description: Registered owner accounts versus retained historical records and unclaimed prospects.
---

Administrative company owner selection requires an active registered account,
not merely an active row in the account directory. Historical records and
unclaimed intake prospects remain retained but cannot be selected as owners.
Deletion and deletion-recovery exclusions remain independent requirements.

**Why:** The user repeatedly reported the full historical account list in Crear
Mover after deletion filtering had been claimed fixed. The live check showed
that those additional retained records had no registered sign-in identity;
filtering only local activity and deletion operations did not resolve the issue.

**How to apply:** Apply the same registered-account eligibility to owner choices
and the create-time check. Newly claimed accounts can become eligible without
requiring a platform role. Never delete historical records, auto-claim a prospect
or grant roles just to make the owner selector look correct.
