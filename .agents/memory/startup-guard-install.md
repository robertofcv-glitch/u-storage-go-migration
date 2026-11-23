---
name: Startup guard installation
description: Owner-approved pattern for installing reviewed SQL guards at app startup, and the one-time role-grant marker rule.
---

The owner prefers that Publish alone makes the live site work; they will not run
queries and do not want to keep reapplying roles. On 2026-11-06 they approved
installing the reviewed current-role guard chain at startup (same pattern as the
earlier quote-history safeguard) plus a one-time Capture requests grant for
Vendedor U-Storage. Same day the owner asked that Commercial capture assisted
sales, finish any draft and continue any quote (capture + Quotes management),
granted once the same way; the Ventas roles were fixed and must not be touched.

**Why:** Publish never copies functions/triggers, so manual-console plans kept
leaving production behind the code ("we can't keep going in circles").

**How to apply:**
- Startup installs: own pool, advisory lock, short lock_timeout, all files in ONE
  transaction, verify the readiness contract before COMMIT, roll back on any
  error, stay fail-closed and retry next start. Keep the reviewed files' drift
  stops (prerequisite digest checks); never loosen them to make install pass.
- One-time data grants need a durable activity_logs marker and must not be
  re-applied after the owner removes them in the editor.
- The isolated launch-preview snapshot can carry an older guard than production;
  a refusal there is expected and is not evidence about production.
- logEvent drops unknown `result` values; allowlist new ones per event.

The owner also approved automatic installation of the reviewed service subsection
completion guard on their next Publish, so they can publish and test without SQL.
This permits only the known predecessor-to-current function replacement, not
other schema, data, role or trigger changes.

**Why:** The owner explicitly chose publish-time installation rather than a
manual database step.

**How to apply:** Package the reviewed SQL in the release, use the same bounded
transaction/drift-stop pattern, verify without rewriting on later starts, and
refuse incompatible production startup. Do not publish or write production from
the development session.
