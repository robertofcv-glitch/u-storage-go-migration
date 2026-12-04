# Service surveys

## Screenshots

These captures use isolated synthetic records, not live customers or delivery
evidence:

- [Customer form, desktop](survey-captures/service-surveys-desktop.jpg)
- [Customer form, phone](survey-captures/service-surveys-mobile.jpg)
- [Questionnaire editor](survey-captures/service-surveys-editor.jpg)
- [Enlarged-text layout](survey-captures/service-surveys-zoom.jpg)
- [Invalid-link state in the running application](survey-captures/survey-invalid-link.jpg)

## Release and browser-only checklist

Merge the reviewed change, then republish the application using the existing release process.
No SQL console work, provider activation or historical outreach is required.

1. Sign in with a role authorized to manage ratings (`module:ratings` plus
   `action:ratings:manage`, or Super Admin). Open **Atención al cliente → Encuestas**.
   Refresh its direct URL and verify it remains in Atención al cliente.
2. Check the initial eight Spanish questions against the supplied paper. Questions
   1–7 use 1–5; question 7 accepts **No me tocó pagar / No aplica**; question 8 is
   1–10. The example handwriting was not imported.
3. Preview the form. Try low ratings on questions 2, 3, 5, 6 and 7. Change payment
   to No aplica or a 3–5 rating: the diagnostic choice must disappear and clear.
4. Choose **Servicio realizado**, **En servicio**, or **Desactivada** for automatic
   email and publish. Add/revise/reorder/deactivate a question or option; publish
   again. Inspect the inactive view and earlier published version. Previously
   issued invitations must still show their original questionnaire.
5. With an approved test service and customer contact, reach the selected stage
   through its normal guarded service actions. The survey panel separates the
   invitation, email attempt, prepared WhatsApp message and response.
   Automatic email is only scheduled by an actual new transition. Loading an old
   service, republishing, changing settings or restarting never emails old customers.
6. Check email status. **Accepted** means the provider accepted the message, not
   that the recipient received or read it. Missing contact/provider readiness and
   definite failure allow a deliberate new request after correction. Ambiguous
   acceptance requires provider review; do not create another attempt.
7. Choose **Enviar WhatsApp**, then open the prepared message. It must contain the
   exact same `/encuesta#…` URL as the email/invitation. Opening WhatsApp is not
   evidence of provider delivery. No WhatsApp Cloud/template activation is involved.
8. Open that URL in a signed-out browser on a phone. No account is required.
   Submit with a required answer missing: submission must fail. Complete all
   required questions, optionally add comments/name, and submit once. Confirm
   **Encuesta terminada**. Reloading or submitting simultaneously cannot create a
   second accepted response. Name/bearer access is not a legal signature.
9. Return to Servicios and refresh. A completed service must show **Terminado ·
   Calificado**; a readable record without an overall response shows **Terminado ·
   Sin calificar**. If feedback storage cannot be verified, it shows unavailable,
   not unanswered. Check list, Kanban, summary counts and rating filters.
10. For a survey answered during **En servicio**, verify the operational stage,
    actual start/completion records, money and Commercial recognition did not change.
11. With historical-entry authority, select one eligible historical service and
    **Registrar encuesta histórica**. Select the matching published version (or the
    already issued version), capture actual collection date, source and evidence.
    Leave absent/illegible answers explicit; never guess a score. An actual overall
    rating plus this recorded-survey evidence counts as rated even when other detail
    is incomplete. Without an overall score it does not count as rated.
12. Test with a read-only ratings role and Operations-only role. Workspace
    visibility must not authorize configuration, outreach or historical capture.
    Check expired/revoked/invalid links show safe states without service details.

Use only approved real recipients for any live delivery check. Development and
isolated tests stay outbound-paused. The automated checks use synthetic services
and provider stubs; their screenshots do **not** prove live email delivery.

## Setup and compatibility

The startup installer applies only `migrations/0101_service_surveys.sql`: additive
survey tables/indexes, without rewriting operational stages, existing ratings,
feedback markers, permissions or customer communications. The exact migration is
bundled with the server build. Initialization is protected by a transaction lock
and a durable settings marker. Repeated startup does not restore inactive records
or replace staff changes. Missing or unreadable survey storage is unavailable.

The existing approved HTTPS application origin (`APP_URL`) and session encryption
secret are used to protect invitation links; no new provider or secret is needed.
Missing origin/protection is surfaced by the corresponding sharing action rather
than substituting a preview or administrative URL. Survey URLs put the bearer in
the fragment. The public page bypasses auth/analytics initialization, uses
same-origin requests with no-referrer and no-cache headers, and returns only a
service folio, never contacts/addresses/payment context.

Only new execution transitions schedule automatic mail. Work created while
outbound-paused is permanently suppressed; unavailable-provider and missing-contact
attempts do not restart automatically. Frozen mailbox generation/cutoff/environment
must still match at dispatch. Claims commit before the provider call; interruption
or uncertain acceptance is quarantined for review, never automatically resent.
Manual historical invitations are separately audited new requests, not a replay of
old suppressed markers or an inference of performance.

The existing `service_feedback_requests` row remains legacy issuance evidence.
Its `rating_id`, timestamp, and suppressed timeline event are never promoted into
proof of email delivery or of a completed questionnaire. New accepted responses are
service-unique and preserve their published questionnaire version.

## Focused checks

`npm run test:service-surveys` covers the survey contracts, isolated storage,
real active-role HTTP boundary, rendered questionnaire/editor/service states,
service grouping and private logs. `npm run check` checks types and platform UI
rules. No full-platform suite or production sends are part of this verification.
