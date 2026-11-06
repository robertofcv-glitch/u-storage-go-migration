# Current stored role authority

## Contract

For staff, resolve an active account, its active assignment, the explicitly
selected retained role identity, its active/non-retired definition, and its
current stored permission rows. Never union assignments, infer a role from its
display name, or turn a generic administrator marker into authority. An absent
selection can derive only a sole retained identity; historical revoked/missing
choices prevent automatic fallback. Revoked selected slugs remain denial
sentinels until the user makes another valid explicit choice.

Section grants authorize bounded reads. `action:<section>:manage` plus its
matching section grants authorize management where the domain permits it.
Independent service, Mover lifecycle, finance and supervisor capabilities remain
separate. Finance/supervision also require quote management. Module access alone
does not bypass private draft ownership, customer/company membership, payment
evidence, stage/concurrency, document/readiness, impersonation, or launch gates.
The owner chose a separate **Capture requests** action (`capability:quotes:assisted`).
Sales viewing alone stays read-only, and quote-management authority does not
implicitly grant capture. The bounded initial-capture flow remains narrow:
Sales plus explicit creator-only capture can create drafts and edit, continue
and submit only leads whose stored authenticated creator is that employee.
Follow-up assignment is not creator evidence. The owner's intended production
policy is **Ventas US** for that bounded flow and **Commercial** for cross-lead
continuation and quoting progression. Cross-lead work requires the separate
current quote-management action; these display names never grant authority.
General lead viewing remains separate from continuation and editing;
it cannot reassign or manage unrelated/downstream commercial work.

The existing `POST /api/admin/quotes` creates `manual_admin` quotes and requires
Quotes plus quote management, not assisted capture. This management-only path
does not authorize starting assisted drafts; the two assisted URL prefixes
retain their separate capture requirement.

Canonical Super Admin requires the retained active `super_admin` definition,
active assignment and an explicitly stored wildcard. Redundant section rows
beside that wildcard do not veto it. New editor saves use canonical `["*"]`;
ordinary requests never rewrite stored rows. It retains future-section authority
and protected recovery. Historical `isSuperAdmin` alone has no runtime fallback.

## Reviewed authority surfaces

| Surface | Current authority | Additional boundaries |
|---|---|---|
| Navigation, page gate, role recovery | Current selected identity and module/capability rows | No union; explicit recovery choice; restricted selected role does not inherit owned Super Admin |
| Administrative route prefixes and aliases | Fresh `requireAdmin`, module checks, explicit action adapter | Unsafe verbs require matching action; assisted initial capture is bounded separately |
| Customer-shaped quote/PDF/inventory routes | Customer ownership or fresh selected quotes policy; management for staff mutations | Private drafts, commercial stage, frozen delivery and customer workspace checks remain |
| Ratings | Current ratings section; protected administration remains explicit | No generic administrator or historical root flag |
| Company/operations resource management | Current companies section and management action; independent lifecycle capability | Company owner/team scope, document reviews and readiness are not replaced |
| Commercial lifecycle, sourcing, service execution, finance, additional charges | Current selected role policy rechecked in protected transactions | Capabilities, money/provider evidence, domain state and replay identity remain independent |
| User maintenance, role policy edits, retirement, recovery and reconciliation | Current canonical Super Admin where protected; exact current actions elsewhere | Last administrator protection, no impersonation, immutable IDs and audit |
| Alternate per-user permission PUT | Retired with `ROLE_POLICY_REQUIRED` | Historical flags retained for review, not made true to repair access |
| General database browser | Current database policy/action; security identity/policy/audit table writes blocked | Cannot replace managed role/assignment/invitation workflows |
| Narrow city-pricing writer | Settings module and action, transaction-current policy | Scoped city commands only; no general write or historical repricing approval |
| Dedicated inbox writer | Source-policy lease through the inbox transaction commit | Does not copy role authority into remote storage or enable intake/sending |
| Installed commercial/finance/outcome SQL guards | Current role helpers and one-policy owner eligibility | Immutable financial, provider/webhook, ownership and commercial predicates retained |
| Pending platform invitations | Original stable retained role identity's current active assignable definition | Original tokens, recipient verification, versions/status/expiry/issuer checks retained |

The old boolean vocabulary is only an adapter:

| Historical name | Explicit current authority |
|---|---|
| `canManageUsers` | `module:users` + `action:users:manage` |
| `canManageMovers` | `module:companies` + `action:companies:manage` |
| `canManageQuotes` | `module:quotes` + `action:quotes:manage` |
| `canManageSettings` | Settings module/action; technical communication and payment routes use their corresponding section/action |
| `canAccessDatabase` | `module:database` + `action:database:manage` |
| `canManageAdmins`, `isSuperAdmin` | Canonical current `["*"]`; no ordinary standalone staff-management action |

Every section management action and independent supported capability is exposed
in the role editor. The report includes the exact current catalog mapping,
historical conflicts, missing definitions, retained assignments, duplicate
display-name candidates and retirement state. Similar display names are never
a proposed identity merge.

## Transaction ordering and notifications

Commands take compatible table/row locks before validating the actor,
assignment, selected definition and current rows. Policy edits/retirement take
the conflicting management locks first. An edit cannot commit between a
command's authoritative validation and that command's commit. This applies to
replay authorization too; historical committed evidence is not rewritten.

Direct sourcing services also validate the current role inside their transaction
before quote locks or replay lookup; they do not rely on HTTP middleware being
present. Partner responses retain their separate company-membership authority.

Authenticated SSE carries only an opaque semantic revision. The server checks
the shared source database every 750 ms, not an in-process-only event bus.
Each session reloads its stored explicit selection. Browser open/reconnect and
online refresh identity; normal focus and 15-second identity refresh bound
missed notifications. Notifications themselves never grant permissions.
Disconnected UI can be stale; server checks still deny unauthorized requests.

A verified identity-scope change replaces the private QueryClient and remounts
protected forms. Late unabortable queries and mutation callbacks retain the
retired client, not the next scope's protected cache. Identity read failures
cannot turn cached permissions into authority.

## Invitations

New invitation audit binds the retained role ID. Historic fingerprint material
remains audit evidence, not an activation equality prerequisite. For issued
pre-change invitations without that audit binding, the same retained slug must
predate the invitation; managed role IDs/slugs cannot be deleted/reused.
Permissions, names and storage-row replacement alone do not require another
invitation or send. Retirement revokes pending invitations and retains history.
Wrong email, replaced token, expiration, revocation, consumption, invalid issuer
or unassignable role still blocks activation.

## Controlled reconciliation and release

Legacy missing-definition repair is now inspection-only. It must not recreate a
policy from a familiar slug. New identities cannot reuse retained assignments,
invitations or role audit history, even when an old definition is missing.
Exact assignments through the authority review preserve historical flags and all
other assignments; they do not synchronize legacy booleans into a new policy.
Allocating a canonical role to a legacy-only account requires a current canonical
Super Admin reviewer, registered verified corporate identity, an exact target
preview and its approval digest. An old root flag cannot approve self-conversion.
Account recovery may select an already valid assigned canonical role; it does
not allocate one. If no current canonical reviewer exists, stop for a separately
approved owner-maintenance repair; never introduce a runtime flag fallback.

Read-only production configuration, installed-function metadata and deployment
telemetry were inspected on 2026-11-06 UTC. No production data/schema was changed,
invitation sent, service enabled or application published.

### Target-specific production findings and proposed diff

| Stable role identity | Observed policy | Proposed addition, separately approved |
|---|---|---|
| `ventas_us`, `cd16cedd-a0b3-4083-a976-8aec965e001d`, displayed Vendedor U-Storage / Ventas US | `module:quotes` | `capability:quotes:assisted` only: create, continue, edit and submit authenticated creator's drafts |
| `commercial`, `bd283e55-11d9-46a1-bb3f-d03bfb16b0a5` | Existing seven section grants, including quotes | `action:quotes:manage` only: cross-creator continuation and quoting, not implicit capture or finance |
| `ventas`, `8a241cdd-c9d7-4147-a0e3-b098ab197bf9` | Quotes plus capture | No change |

Preserve all other policies, assignments, historical flags and evidence. These
are proposals, not applied changes or inferred grants from display names.
Production has one active allocation of its active canonical Super Admin role
with an explicit wildcard and redundant section rows. That retained wildcard
remains usable under the new contract without a legacy flag or cleanup.

The broader read-only reconciliation snapshot found:

| Check | Observed result | Proposed handling |
|---|---|---|
| Active legacy-only accounts with an old permission row/admin marker but no active defined role allocation | 0 | No assignment conversion proposed |
| Retained non-persona assignments missing a definition | 0 | No definition recreation proposed |
| Duplicate role display names, case-insensitive | 0 | Never merge identities by name |
| Retired `operaciones`, ID `48bdf314-e1a5-49e1-8897-14858b719511` | One retained assignment, no active allocation to an active definition | Preserve history; do not reactivate or substitute `operations` |
| Old true management/root flags on active non-Root allocations | Commercial: 1; Customer Service: 1; legacy Admin: 1 | Flags have no effect; review the exact allocated role's actions, not its name |
| `ventas_us` | 20 active allocations, Quotes module only | Proposed capture addition above; no bulk account reset |

All eight active non-Root definitions currently have no `action:*` grants.
Their modules are preserved, not silently upgraded into management. This affects
Accounting (0 active allocations), Commercial (1), Customer Service (1),
Direccion (2), legacy Admin (1), Operations (1), Ventas (0) and Ventas US (20).
Counts describe allocations, not verified published sessions or a union of roles.
Ventas retains its separately stored capture capability. Direccion retains its
separately stored service-read capability. Other desired management actions must
be approved in the role editor individually before those workflows are expected
to work; no proposed grants beyond the two explicit rows above are inferred.
The detailed authenticated report supplies exact account/assignment IDs and
per-allocation flag comparisons for review without storing account PII here.

Production's installed commercial guard still reads historical permissions and
lacks the initial-capture exception. The current-role lock and guard-contract
functions are absent. Because the application unconditionally called the lock
function, every staff save and superadmin deletion failed with SQLSTATE 42883
after publishing. The application now calls it only when installed; otherwise
the route's current-role check is the authorization, as before the helper.
The complete installed-function scan found legacy flag
references in `commercial_outcome_actor_allowed`, `guard_additional_charge`,
`guard_quote_closure_action`, `guard_quote_commercial_write`,
`guard_quote_receipt`, `guard_quote_refund` and
`quote_unresolved_initialization_allowed`; the staged replacements cover all
seven, not just the first failing capture guard.
Telemetry confirms repeated assisted-draft POST failures
with HTTP 503 / SQLSTATE P0001 on the successful published revision, while other
starts and finalizations succeeded. This localizes a real insert failure but does
not identify the affected account or prove every failure's precise constraint.
Isolated tests separately reproduce and validate the repaired guarded journey.

1. Review and approve the target-specific schema and policy diff. The reviewed
   guard sequence is `0075_assisted_initial_owner.sql`, then
   `0076_current_platform_role_authority.sql`, then
   `0077_current_platform_role_guards.sql`, after their existing commercial
   prerequisites. Unexpected guard bodies stop installation. The development
   compatibility manifest is not a production installer or startup migration.
   Replit's managed Publish schema diff does not migrate functions, triggers or
   stored procedures. These guard objects therefore need a separately approved,
   platform-supported SQL-console installation by engineering, not a deploy hook,
   startup DDL or a workaround connection to production. The owner is not asked
   to execute queries. See the official
   [Publish database changes guidance](https://docs.replit.com/features/data-and-storage/publish-database-changes).
2. Ensure an approved canonical Super Admin assignment exists before ordinary
   staff release. Keep that reviewer's explicit role choice. Install the approved
   guards through approved engineering maintenance, release the merged code, then
   apply only approved role grants through the new role editor (or separately
   approved exact-target maintenance). Republish alone does not add those grants.
3. In **Roles → Review historical permissions**, open the read-only report.
   Identify exact account/role IDs. Review conflicting flags and missing,
   retired or duplicate identities; do not guess an assignment or merge names.
4. Preview each exact proposed assignment. Apply only its displayed digest.
   Repeated application is idempotent/audited; revoked assignments cannot be
   restored by this path. Other assignments, selected sessions, legacy flags,
   invitations and historical evidence remain unchanged. Inspect each existing
   role's explicit actions separately; no bulk action grants are inferred.
5. Keep general-write, outbound, payment/dispatch and publication approvals
   separate. Installation and data reconciliation are not startup behavior.

## Owner decision 2026-11-06: install on Publish

The owner asked that the active role alone let people do what the role intends,
without manual database work or reapplying roles, and chose **Fix both on
Publish**. This supersedes the manual SQL-console step above for this guard
chain only:

- At startup (`server/platformGuardInstall.ts`, called from `registerRoutes`)
  the live site checks `platform_role_guard_contract()`. If missing, it runs
  0075 → 0076 → 0077 in **one transaction** under an advisory lock with a 5s
  lock wait, verifies the contract before COMMIT, and otherwise rolls back
  everything. The reviewed files still stop on unexpected guard bodies
  (0075 requires prerequisite digest `c1a7439b…`). Failure leaves quote
  commands fail-closed and retries on the next start. Logged as
  `platform.role_guard_install` (`ready` / `installed` / `failed`).
- One-time grant: `capability:quotes:assisted` (Capture requests) is added to
  the active `ventas_us` role only, under the role editor's lock set, with an
  `activity_logs` marker `platform_role.owner_approved_capture_grant`. It is
  never re-applied, so a later removal in the role editor sticks. Logged as
  `platform.capture_grant`. No other role, user, flag or `action:quotes:manage`
  changes. Built-in `ventas` already has Capture requests.

Evidence before release: a production-shaped isolated rehearsal
(`server/currentRoleAuthorityInstall.integration.test.ts`) starts the real app
on a database with the old guard and no current-role functions, then a
Vendedor U-Storage seller (Quotes only before startup) starts, saves, reopens,
estimates and submits through both assisted URL prefixes and sees the request
in Sales; other creators' drafts are refused; drift rolls back completely; an
owner removal is not re-added. The full chain also applied cleanly (and was
rolled back) in a transaction on the workspace development database, whose
guard digest matches production. The isolated launch-preview snapshot has an
older commercial guard, so the installer correctly refuses there.

### Owner republish/retest checklist after the separately approved release

The owner is not asked to execute SQL.

- Republish only after approved schema/target-specific reconciliation and the
  release checks are complete. Complete the two approved role edits before
  declaring capture restored; no query execution is required from the owner.
- With a Ventas US account, start a new draft, save, leave/reopen and submit it.
  Confirm another creator's draft has no edit/resume/submit authority, even when
  the follow-up owner is that employee. With Commercial, continue a different
  creator's draft and advance review without bypassing payment/stage safeguards.
- Keep an owner session and a representative restricted staff session open in
  separate browsers. Verify the exact selected role in each.
- Add a section and its action; confirm the recipient sees the section/action
  without signing out. Remove the action, then the section; confirm controls
  and page access change without a manual refresh.
- While disconnected, confirm a direct disallowed request fails; restore the
  connection/focus and confirm the dashboard recovers.
- Open an unsaved protected form before revocation; confirm it cannot survive
  or submit after the scope changes. Return to the section after a new grant
  and confirm old data/late results do not reappear.
- Activate a valid already-issued invitation after a harmless role rename or
  permission save; separately confirm revoked/expired links remain blocked.
- Verify client and Mover company scope, private draft ownership, financial
  approvals and operational readiness remain unchanged.

### Evidence and acceptance boundary

Isolated browser sessions measured committed grant delivery at **505 ms** and
revocation at **818 ms** in the final focused run. Separate HTTP-stream tests observed
about **0.7 seconds**. Synthetic tests cover actual installed guard migrations,
contradictory flags, custom roles, no-union selections, policy/command locking,
current-policy invitations, stale forms/responses and disconnected recovery.
These are not published-account or real-provider verification.

Synthetic evidence includes the real initial-owner and current-role guard chain,
creator-only parent/child writes and missing-creator denial; read-only snapshot
transactions; financial/final-offer protections; audited reconciliation and
corporate eligibility; current-policy invitations; browser action controls,
scope retirement and recovery. Historical batch classification retains its
stricter no-obligation boundary independently of interactive review entry.
Published-account verification and production installation remain separate
release prerequisites, not claims established by isolated success.

## Final verification

All 21 configured shell validation groups passed across the automatic run and
two bounded named runs. The aggregate run exceeded the completion validator's
30-minute waiting window because browser groups share a lock; the unfinished
groups were then run to completion without dropping tests or changing the lock.

The final regressions include canonical wildcard-plus-section reassignment
with multiple root holders, last-root protection despite contradictory old
flags, management-only manual quote creation without assisted capture, and
first-claim bootstrap preserving a previously revoked root allocation.
Type checking and the platform dropdown audit passed.

These are isolated test results, not verification of published staff accounts.
Production installation, the two target role-policy changes and the owner’s
published-account checklist above remain separately controlled.
