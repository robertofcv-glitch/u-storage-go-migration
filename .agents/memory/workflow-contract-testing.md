---
name: Workflow contract verification
description: Avoid confusing saved-context reads and legacy assertions with the intended product contract.
---

Test client-derived classification at the write boundary, not by banning every
mention of classification fields in frontend source. Saved server context must
remain readable so draft reload can restore branch identity.

**Why:** A source-wide prohibition misclassified legitimate assisted-draft
hydration as unsafe submission. A separate regression also expected a legacy
dispatch label despite the documented canonical commercial stage.

**How to apply:** Establish the expected behavior from the workflow definitions
and restricted launch requirements before changing assertions or product logic.
Keep negative tests for forged writes, and test reload/resave as well as creation.

Real-time deadline fixtures need setup and lock-wait headroom during parallel
validation; do not loosen the application's deadline checks to fix fixture
expiry.

**Why:** Individually passing bidding cases expired during concurrent browser
builds, while a page-load timeout occurred after the expected page rendered
without browser errors.

**How to apply:** Keep actual expiry assertions and database guards. Give test
deadlines realistic margins and use DOM readiness plus rendered assertions
rather than waiting for unrelated page resources.

After task merges, distinguish frontend hot reload from a restarted backend
before diagnosing old catalog responses as a database rollout problem.

**Why:** The preview displayed newly merged controls while its long-running
server still returned the previous catalog contract. Restarting loaded the
correct working list without applying a database transition.

**How to apply:** Compare the running API's response to the merged contract,
restart the existing application workflow once when server code is stale, and
verify the response afterward. Do not migrate or reset data merely to compensate
for an old server process.

Very short real-time bidding fixtures can expire while unrelated validation
suites run concurrently. First rerun the exact failing suite on its own before
changing application deadline rules.

**Why:** Concurrent completion validation produced closed-round errors where
tests expected valid bids or version conflicts; the unchanged exact command
passed when run alone. The application correctly enforced its deadline.

**How to apply:** Distinguish fixture scheduling sensitivity from product
regressions. Preserve authoritative deadlines and report both the initial
failure and isolated result; do not silently relax production guards.

A workspace-configured database inspection does not identify the preview's
database when its launcher overrides the child process connection.

**Why:** A launch preview used a separate prepared local target, so inspecting
the inherited source connection could not establish its readiness or approval.

**How to apply:** Trace the running launch command to the selected target before
requesting target-specific activation. Bind local approval to the prepared
snapshot rather than letting a replacement dataset inherit it.

Do not treat a merged task's activation report as a main-preview runtime
attestation. A repair in one workspace does not establish readiness in another.

**Why:** An earlier successful local activation report coexisted with an absent
receipt and missing schema in a later workspace. Without a recorded target
fingerprint, the evidence could not establish where the historical activation
ran or why its local state differed.

**How to apply:** Record the environment and dataset fingerprint with activation
evidence. Inspect the actual reported workspace after merge; require its own
target-specific approval if needed. Never transfer private approval receipts or
claim signed-in success from disposable tests or capability calculations.

Verify the destination screen after navigation, not just the URL and text that
also exists on the source screen. Browser fixtures must route reactively and
answer the destination's real authorization-read contract.

**Why:** A quote test's URL changed while its static fixture kept rendering the
list, so old assertions appeared to cover detail navigation without ever
mounting its authorization boundary or origin evidence.

**How to apply:** Assert a destination-specific control and its rendered content
after clicking. Preserve application access checks; supply explicit synthetic
authority in the isolated fixture rather than bypassing the boundary.

UI-only regressions need complete synthetic response shapes for all mounted
sections, not just the field being tested.

**Why:** A malformed sibling-section response can cause render loops or block
navigation, falsely suggesting the presentation change broke the workflow.

**How to apply:** Match the real read contract and run the fixture in an isolated
test server. Keep application readiness checks and React-error assertions intact;
do not weaken them to compensate for an incomplete fixture. Include the shared
shell's complete synthetic identity, not just permission bits. When a control
times out, inspect page errors first: a shell identity render failure can blank
the page after its initial heading appeared.

Company-mismatch tests must pin the request's company scope independently of
the body's expected company, and supply explicit scope for protected mutations.

**Why:** A dual-company owner can legitimately use a body-scoped request for
either company. Older fixtures confused that authorized selection with a stale
editor, or tested missing-context rejection instead of the intended role denial.

**How to apply:** Use a header or query scope that deliberately conflicts with
the editor expectation when testing conflicts. Keep ordinary requests properly
scoped before asserting role or foreign-resource denial; never weaken runtime
authorization to restore a session-only fixture assumption.

Availability assertions should target the named controls of their own feature,
not page-wide control counts or assumed parent depth.

**Why:** Shared admin workspaces expose independent lifecycle and participation
actions together; adding a legitimate lifecycle switch must not redefine the
participation-unavailable contract. Presentation wrappers also change without
changing those control identities.

**How to apply:** Assert each expected control by its accessible name and retain
its disabled/no-write checks. Do not disable unrelated actions or reduce
authorization coverage merely to satisfy a stale fixture.
