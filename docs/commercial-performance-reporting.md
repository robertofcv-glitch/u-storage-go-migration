# Commercial performance reporting

## Reading the dashboards

| Surface | Population / dates | Meaning |
| --- | --- | --- |
| General overview | Current submitted quote list; all time | Recent quotes and totals exclude drafts. Badges show the same commercial work placement as Sales, not legacy operational labels. |
| Analytics overview and status distributions | All-time submission cohort, independent of the funnel's local filter controls | Current commercial placement, including authorized administrative advances. Verified performed services come from the funnel outcome evidence, never a legacy `completed` label. |
| Quote trend | Submitted records only, creation date UTC, last 30 days | Record creation activity; not the timestamp of a commercial milestone. |
| Quote funnel | Submission-date cohort, UTC inclusive date filters, observed at report time | Unique current placements versus separately evidenced reached milestones, money by currency and original confirmation-owner credit. Existing historical fallback dates are disclosed; they do not supply timing samples. |
| Commercial overview / lead-generator leaderboard | Real submission evidence, Mexico City month/date boundaries | Generator credit, not current assignee or payment-verifier credit. Undated submissions are separate. |

Only compare totals with equivalent populations, date boundaries and attribution.
A UTC funnel range and a Mexico City calendar month are not identical cohorts.
No report is a settlement-period cash report or accounting revenue statement.

## Stages versus evidence

- Current placement uses the existing commercial classification and administrative work-queue rules: Nueva, En revisión, Enviada al cliente, Cerrada – Programada / Realizada / Perdida / Cancelada.
- A delivered offer awaiting the team's manual confirmation can still be in En revisión. Conversely an administratively advanced quote can be in Enviada without delivery. Current counts and reached milestones intentionally differ.
- A warning-based administrative booking/loss appears in placement and closed-outcome counts. It does not create verified conversion, money, acceptance, delivery, completed-service sales credit or physical performance.
- All four closed stages stop active stage-duration accumulation. Reopens are separate observed intervals.
- Duplicate quote identities, resends and offer revisions never multiply opportunities or conversions.
- Drafts are excluded; discarded drafts are filtered by existing retained closure records. No historical records are rewritten or backfilled.

## Commercial conversion

The owner clarified that commercial conversion means every quote currently in
**Cerrada – Programada or Cerrada – Realizada**, including administrative advances
with warnings. Count each submitted quote once. The rate is that count divided by
the submitted leads in the same cohort. Lost, cancelled or reopened quotes do not
count as current commercial conversions, even if they have historical payments.

This is the numerator used by the generator ranking, personal/team summaries,
analytics compatibility summary and the explicitly labelled commercial-conversion
figure in the funnel. Financial or physical-evidence outages must not suppress
these stage-based results. The existing API field `confirmed` in the generator
report now carries this commercial-conversion count; it does not attest payment.

## Verified paid milestones

Financial indicators use one read-only evidence predicate. A retained successful
`payment.confirmed` / `full_verified_payment` command and an observed commercial
confirmation timestamp establish historical paid conversion. The command already
ran the existing financial/acceptance checks, including payment-implied acceptance
and authorized verified-provider recovery; reporting does not demand a second
customer acknowledgment.

Successful paid milestone evidence survives later offer revisions, completed service, refunds
and cancellation. A manual attestation, administrative placement, status label or
bare timestamp alone does not qualify. Without a successful-command record, the
legacy fallback retains exact same-currency verified receipt coverage and
customer-acceptance checks, or the existing verified legacy collection rule.
Evidence dated after report observation does not qualify.

This predicate is for reporting only: no command authorization, payment checks,
provider verification, receipt writers or progression safeguards were changed.

## Money and outcomes

Verified collections, completed refunds and remaining approved refund obligations
stay separate and currency-specific. Mirrored service collections are not added
twice to reviewed quote receipts. The deprecated mixed-currency
`averageQuoteValue` compatibility field returns null rather than an invented
single-currency average. The legacy numeric `totalRevenue` field remains MXN net
retained only; the main report shows explicit currencies and financial labels.

Bookings, verified performed services and losses/cancellations are separate.
Performed-service credit still requires matching immutable physical completion
evidence. Cancellation sales-credit policy remains pending owner approval;
undetermined amounts are not silently treated as zero.

## Verification

Run `npm run test:commercial-reporting`, then `npm run check`.
The suite covers shared metric definitions, retained payment confirmation,
administrative placement, revised offers, all four closed outcomes, ledger
exceptions, isolated database reads, existing endpoint permissions, read-only
behavior and real dashboard/funnel components in bilingual desktop/mobile browser
fixtures. Fixture sessions are synthetic; they are not real signed-in production
sessions. No schema installation, production writes, provider calls or publishing
are part of this correction.

## Verification outcome

The original correction passed all 44 checks across ten isolated test files.
The commercial-conversion follow-up added coverage for stage-based conversion,
administrative booking projection, deduplication, financial outages and the
generator-ranking UI. All 47 checks passed across eleven files. The first ten
files passed 46 checks; the generator browser check passed independently to keep
the batch below the shell's time limit. It covers bilingual desktop/mobile
rankings, financial outages, session retirement and the overview's narrow-read
boundary. Its fixture uses the actual browser entry and current navigation/access
wording. `npm run check` and `git diff --check` passed. The application
started and its unauthenticated route rendered. Private dashboard rendering was
checked with the real components in synthetic browser fixtures, not a real
signed-in account.

Completion validation attempted every registered suite rather than this task's
scoped suite. That broader run was stopped under the owner's scoped-validation
rule. It encountered failures in unchanged service-approval fixtures and
unchanged Sales navigation/access expectations (assisted-page destination and
access-denied wording). No full-platform pass is claimed; those checks were not
weakened or removed. The independently completed reporting suite remains valid.

Startup also reported role-guard and manual-loss installer warnings. This task
does not alter those installers, grant access, or repair database protections.
