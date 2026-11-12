# Production quote repair: inspection and approval status

## Result of the current inspection

**Production audit prerequisites verified on the authorized read-only retry.
No repair is required for this dependency. The owner chose to merge these
findings first and defer signed-in acceptance until after republication.
No database objects or customer records were changed. No publication was
performed.**

The original audit-table preparation is recorded in
[the commercial report incident evidence](lead-generator-report.md#deployed-request-evidence-and-approved-development-repair).
That record identifies `public.quote_audit_events`, added to managed development
from the existing commercial foundation declaration. Its prerequisites are:

- All eleven columns declared in `0017_quote_commercial_foundation.sql`:
  `id`, `quote_id`, `event_type`, `actor_id`, `actor_type`, `owner_id`,
  `entity_id`, `revision`, `reason_code`, `changes`, `created_at`.
- Primary-key index `quote_audit_events_pkey` on `id`.
- Valid, ready B-tree index `quote_audit_quote_time` on `(quote_id, created_at)`.
- `public.quote_history_immutable()`, a PL/pgSQL trigger function whose reviewed
  body rejects mutation with `Quote audit and action history is append-only`.
  PostgreSQL `md5(prosrc)` for that body is
  `6db95c584da156c6212b25b1f49f4f73`.
- Enabled ordinary row trigger `immutable_quote_audit`, BEFORE UPDATE OR DELETE
  on `public.quote_audit_events`, unconditionally bound to that function.

The quoted conversational handoff itself is not preserved in the tracked
documentation. The audit-table incident record establishes the corresponding
table/index dependency; it does not establish today's production failure.
Do not use the quote as authority to install every object in
`render-commercial-guard-handoff.ts` or the commercial migration manifest.
That generator includes unrelated financial, payment and outcome guards.

## Fresh target evidence

| Target | Observed result | What this does not prove |
| --- | --- | --- |
| Managed development | Read-only catalog inspection succeeded. All eleven audit columns exist; both audit indexes are valid/ready with the intended definitions. `pg_get_functiondef` shows the reviewed append-only function, with the body hash above. `pg_get_triggerdef` shows `immutable_quote_audit` bound to it, BEFORE DELETE OR UPDATE FOR EACH ROW, enabled `O`, without a WHEN clause. | No production installation or real authenticated application result. No development preparation was necessary or performed. |
| Local launch preview | Private dataset/rehearsal proofs were checked before attempting the dataset-derived loopback connection. The PostgreSQL listener at loopback port 55439 refused connection (`ECONNREFUSED`); marker/catalog inspection could not complete. | Preview schema is **unknown**, not absent. Prior preview readiness is not fresh evidence. No preview preparation was performed. |
| Production | Deployment metadata identifies the public autoscale site at `https://u-storage-go.com.mx`, with a successful build. The first read-only metadata call was refused because an authenticated user was required. After the owner requested a retry, the same supported production channel succeeded: all eleven audit columns have the intended types/nullability; defaults are `gen_random_uuid()`, `'{}'::jsonb`, and `now()`; the primary-key constraint is on `id`; both intended indexes are valid/ready; the installed PL/pgSQL function has the reviewed definition and body hash; the ordinary, unconditional row trigger is enabled `O`, event mask `27` (BEFORE UPDATE OR DELETE), and explicitly bound to `public.quote_history_immutable()`. | This verifies installed objects on the managed production target, not a successful application request or authenticated acceptance. It does not independently correlate a particular serving process with that physical database. No fallback connection or credential workaround was attempted. |

Catalog reads returned metadata only, not quote contents or customer identities.

## Recognize the later approved installer

`ensureQuoteHistoryRetention()` is already called from route initialization
outside tests. Its existing approval covers
`0076_retained_quote_references.sql`: retained quote identity, activity/status
history references and their guards. It uses an advisory lock, short timeouts,
transactional installation and readiness checks.

Managed-development inspection also found:

- `quote_history_references` and its valid/ready primary-key index;
- the reviewed `guard_quote_history_reference()` and
  `immutable_quote_history_reference()` definitions;
- enabled identity triggers on `quotes` and `quote_history_references`;
- enabled live-root insert and immutable-history triggers on both
  `quote_activity_log` and `quote_status_history`.

This recognizes installed protections, but is not a full retention-readiness
certificate (this inspection did not independently check reference coverage or
all foreign keys). The retained-history installer relies on the existing
commercial append-only protection; it is not a general commercial-guard
installer and must not be expanded to repair `immutable_quote_audit`.
The current-role installer is likewise not authority for general history DDL.

The successful production retry also found all six retained-identity and
activity/status-history triggers above enabled, unconditional and bound to
their intended functions in `public`, with the intended event masks. Their
presence is recognized and preserved; retained-identity function bodies and
reference coverage were not independently recertified by that retry.

Do not repeat the superseded manual retained-identity rollout instructions, run
the full commercial handoff, or assume another unchanged publication repairs
custom objects.

## Remaining execution gates

1. **Completed:** supported read-only production inspection of the audit
   columns/defaults/primary key/index definitions and validity, installed
   function definition, and trigger binding/events/condition/enabled state.
2. **Decision: no installation.** The inspected audit objects match the reviewed
   prerequisite definitions. Preserve them. Do not reinstall the function or
   trigger, expand an existing installer, or publish just to repair this
   already-installed dependency. Managed-development parity currently needs no
   audit table/index addition either.
3. No repair delta or application code changed, so missing/partial-object repair,
   repeat-execution and rollback rehearsals are not applicable to this no-op
   decision. No new regression/typecheck result is claimed. Existing fixture
   results remain source evidence, not real production acceptance.
4. **Deferred by the owner until after merge and republication:** obtain an
   authorized real application session and explicit approval for a
   disposable test quote and the exact save/submit, reload/reopen and history
   read operations. None is currently available or approved in this task.
   The available capture browser cannot sign in or reuse the owner's session,
   and no supported real-session automation capability was found.
   Production outbound is live: establish a no-send test path before any write;
   do not submit a quote if it could trigger unapproved notifications.
   Do not use an existing customer quote, synthetic authentication or a
   screenshot of a login page as acceptance.

## Owner handoff

- **Source readiness:** existing audit declaration and append-only definitions
  identified; no new installer or permission changes introduced.
- **Development preparation:** audit table/index/function/trigger already
  installed; preserved without changes.
- **Production installation:** existing audit table/index/function/trigger
  verified through the supported read-only channel; no installation needed or
  executed. The initial metadata-access blocker was cleared by the retry.
- **Authenticated acceptance:** deferred by the owner until after merge and
  republication. An authorized session and approved test quote are still
  required; saving, reopening and history access are not verified.

## Owner-selected merge and test order

The owner asked to merge first and test on the republished application. This
revises the original requirement to finish authenticated acceptance before
closing this task. The deliverable being merged is the verified inspection and
handoff, not a new application fix or database installer.

After merge and owner-initiated republication:

1. Identify the actual published build and use a real permitted signed-in
   session. Do not treat the workspace preview as the republished target.
2. Approve one owner-controlled disposable quote and a no-send save path before
   writing anything. Submission is not authorized if it could send a message.
3. Save the approved change once, reload/reopen the same quote, and view its
   history. Correlate the observed result with narrowly scoped read-only
   persistence/runtime evidence.
4. Report the actual result. If saving fails, preserve the support reference and
   diagnose that failure; do not reinstall already-correct audit protections.

Publication is not necessary to install this already-present dependency and is
not itself proof that saving works. No publication, message, payment, deletion
or real-customer diagnostic edit is authorized by closing this task.
