# Dependency security maintenance

The dependency audit on 2026-10-25 reported 100 advisory/package findings
(58 high, 37 moderate, 5 low). After remediation, both the Replit dependency
scanner and `npm audit` report zero findings, including development dependencies.

## Compatibility choices

- Use Node 22.12 or newer. The patched `sanitize-html` line requires this
  runtime; `.replit` and `package.json` declare it.
- Zod 4 uses explicit record key schemas. React Hook Form distinguishes raw
  input from parsed output; shared form fields preserve that output type.
  Toku fiscal data uses `prefault` so missing objects still run nested defaults.
  Do not switch application imports to `zod/v3` to avoid migration errors.
- Puppeteer was unused in application code and scripts. Removing it eliminates
  vulnerable ZIP/FTP dependencies without changing browser features; existing
  browser checks continue to use Playwright.
- UUID stays on the patched CommonJS-compatible 11.x release. ExcelJS and the
  current Google API packages use `require("uuid")`; an ESM-only override is not
  compatible with those parents. Their calls use the retained `v4()` API.
- Drizzle Kit's latest stable release still includes the retired
  `@esbuild-kit/core-utils` loader. Its nested esbuild is overridden to a patched
  0.25.x release, not removed or downgraded.
- Body parser, redirect handling, IP parsing, Lodash, and both brace-expansion
  major lines have patched overrides because updated direct parents still
  accept the old affected versions. Keep the brace-expansion majors separate.
- XML parsing retains its security override and explicit XML MIME type. The
  application does not serialize untrusted XML; any future serialization must
  enable `requireWellFormed: true` because several upstream fixes are opt-in.

## Checks

```sh
npm audit
npm run check
npm run build
node scripts/run-isolated-tests.mjs server/dependencyCompatibility.test.ts shared/schema.test.ts server/services/inventoryMediaService.test.ts
```

The compatibility tests cover local-only HTTP JSON/form/multipart parsing,
oversized request rejection, CommonJS UUID consumers, Excel round trips, XML
injection rejection, form resolver errors/defaults and nested fiscal defaults.
They use no real accounts, outbound delivery or restored application data.

## Verification results

- Type checking and client/server production build passed.
- Compiled staging startup and API smoke passed all 51 checks.
- New dependency compatibility tests passed all five checks.
- Schema and real image/audio/video/PDF/DOCX tests passed.
- Quote intake, ancillary translation/pricing, final-offer delivery, financial
  reconciliation, Toku and support inbox regression files passed.
- Toku, service preparation and bilingual desktop/mobile ancillary browser
  checks passed. Two browser checks timed out during a parallel run and then
  passed when run independently; no application changes were needed.
- Public development homepage loaded successfully. Signed-in coverage uses
  synthetic isolated providers/accounts, not real hosted sessions.
- The optional wider commercial-journey test still has assertions incompatible
  with the current staffing and customer-ownership guards: it expects an
  unstaffed reservation to be confirmed and an assisted prospect to act as an
  authenticated customer. Those guards were not weakened for this update.
- `server/launchJourneys.integration.test.ts` cannot run because its unchanged
  source declares `context` twice and has an unmatched closing delimiter.
  These unrelated test issues are not evidence of a dependency remediation
  failure, but the wider regression run must not be reported as fully passing.
