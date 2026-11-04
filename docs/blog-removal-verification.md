# Blog unpublish and delete verification

## Evidence and limits

An isolated database with the general pool configured read-only reproduced the
old Marketing unpublish handler's HTTP 500 after authentication and Marketing
authorization passed. Both legacy storage mutations rejected with PostgreSQL
`25006` before changing content. This is implementation evidence, **not** a
diagnosis of the user's original published browser session.

The old handlers performed content writes before a separate audit write, so a
writable target could commit content and then report an audit failure. The
repair tests inject content and audit failures independently: both commands
roll back with no successful response or extra audit entry. Concurrent unpublish
is a draft no-op after the first commit; concurrent deletion returns one success
and then not found.

The new writer is limited to unpublish/delete, uses the startup-selected
database, and checks the authenticated local account and selected Marketing
role inside the transaction. It cannot return a writer or grant ambient write
scope. General writes, migration configuration, quote/account/pricing authority,
and existing create/edit/publish persistence policy are unchanged. No schema
changes or live destructive tests are required or performed.

Public articles and listings now rely only on the API's database publication
state. Empty, missing, and unavailable responses never load bundled samples.
Public requests bypass HTTP cache and revalidate on navigation/focus; failures
hide previous article content and offer retry. Successful admin actions
invalidate public list, article, category and admin-list queries in that session.
This does not push removal to other visitors' already-open unfocused tabs.

Existing view counters remain best-effort only where general writes are
already enabled (fresh-launch/test mode). A telemetry failure cannot turn a
published article read into an error. No public telemetry write authority was
added.

## Repeatable isolated checks

```
node scripts/run-isolated-tests.mjs server/blogActions.integration.test.ts server/blogAuthoring.db.test.ts
flock -x .local/state/browser-validation.lock node scripts/run-isolated-tests.mjs server/blogActions.browser.test.ts
npm run check
```

API tests use real application routes and local authorization with synthetic
Clerk responses and disposable databases. Browser tests exercise actual pages
with synthetic API responses, including confirmation/cancellation, pending
guards, retryable Spanish/English errors, cache refresh, last-post removal,
the bundled `tips-mudanza-exitosa` slug, and existing edit/publish controls.
These checks do not prove real hosted sign-in, production schema availability,
or the original published-session response.

## Owner browser retest after separately approved publication

Do not publish or modify an existing live article just to run this checklist.
First approve the target site and exact disposable article with its owner.
No SQL is needed.

1. Sign in to the approved site with the intended Marketing administrator and
   open **Marketing → Blog**. In browser developer tools, optionally keep the
   Network tab open to capture the failing action's status and safe error code.
   Never share session cookies or authorization headers.
2. For the approved published test article, select **Despublicar**. Confirm a
   success message and **Borrador**, then refresh the list and browser.
3. In a private browser window, open `/blog` and the article's direct URL.
   The article must be absent and its URL must show **Artículo no encontrado**.
4. Open delete for the same approved test article, select **Cancelar**, and
   confirm it remains after refresh.
5. Open delete again and confirm **Eliminar**. The control must remain disabled
   while pending; after success, refresh and confirm the article stays absent.
   Repeat the public checks. Deletion cannot be undone.
6. If any action fails, retain the article and retry controls. Record the action,
   approximate time, HTTP status and safe error code for diagnosis; do not
   assume a failed response means success or manually delete database rows.
7. Optionally verify with an approved non-Marketing account that these actions
   remain inaccessible. Preview synthetic tests are not real-session evidence.
