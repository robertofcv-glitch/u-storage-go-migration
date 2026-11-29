---
name: Scoped validation suites
description: Which named test suites a task should run, and how to handle the browser lock and completion polling window.
---

Run only the named suites for the area a task changed (the task's own checks
and its directly affected regressions), plus the type check. Do not run every
named check for every task. A full run of all suites happens only when the
owner asks (for example, before a big publish). The Run button starts only the
app and the type check; never add suites back to it.

**Why:** Owner decision (2026-11-10). Booting and running all ~22 suites took
about 27 minutes per environment, serialized behind one browser lock, and
pushed tasks to multi-hour durations and high token cost while agents chased
failures unrelated to their change. The user also explicitly asked to stop
full-platform checks and scope review to the task so work can be merged.

**How to apply:** Pick suites whose file lists cover the changed area. Do not
skip the task's own or relevant regression checks, remove tests, relax
authorization, or remove the lock to save time. If a selected batch is large,
the completion validator's ~30-minute polling window can still run out while
suites wait on the lock; run them in bounded batches, keep every result, and
give an audited task-scoped explanation when completion would otherwise restart
every registered command. If stale suite runs are queued on the browser lock,
stop them before running a focused check.

Registering or updating a validation command can append it to the top-level Run
workflow automatically. Preserve the owner-approved Run behavior (application
and typecheck only) after changing a named suite.

**Why:** The registration callback can change Run composition as a side effect,
even when the intended change is only adding a focused browser test to a suite.

**How to apply:** Check the configuration diff after registration. Remove only
the unintended Run entry using the validated configuration replacement flow;
keep the named suite and its command registered.

Completion validation can start every registered suite even for a narrowly
scoped task; manually running the scoped checks does not limit that fan-out.

**Why:** Observed completion validation starting unrelated suites behind the
shared browser lock despite the owner's task-scoped validation rule.

**How to apply:** Do not change or clear unrelated registered checks. If the
completion run exceeds the approved scope, stop it and use the audited validation
exception on retry, listing the scoped commands and their actual results. Do not
claim a full-platform pass or use this to conceal a failing affected check.

Inspect the actual validation-list response before assuming its documented
container shape.

**Why:** The validation callback returned a `commands` array of name/command
pairs while its skill example documented a `workflows` array. That mismatch
does not mean the registered checks are missing or broken.

**How to apply:** Accept the observed shape when selecting scoped checks;
do not re-register or clear working checks to compensate for a response-shape
difference.
