# In-app account branding validation

## Scope and SDK contract

The installed `@clerk/react` 6.17.8 accepts typed per-component appearance on
SignIn, SignUp, and UserProfile. Global appearance supplies shared platform
tokens; only sign-in/up receive the narrow card constraint. Account settings
have separate wide, scrollable appearance. Supported nested CSS selectors
provide hover/focus behavior without structural Clerk DOM selectors.

Each surrounding application screen supplies one official versioned color
logo. Clerk's own logo placement is disabled to avoid repeating it. Logo URLs,
home links, and account paths include the existing deployment base URL.

Server authentication, methods, keys, proxy, verified-email rules, provisioning,
roles, safe-return logic, and embedded quote/reservation signup are unchanged.

## Checks

- `npm run check`: passed.
- `npm run build`: passed, with existing bundle-size and server CommonJS
  `import.meta` warnings.
- `npm run test:clerk-branding -- --live`: passed at 1280px and 390px in English
  and Spanish.
- `node scripts/test-identity-recovery.mjs`: passed for missing identity,
  temporarily unavailable identity service, and verification-required errors.
- `npm run check:brand`: failed on the **pre-existing** `#502864` reference in
  `client/src/components/ui/address-autocomplete.tsx`. Confirmed present in the
  unmodified revision; no brand checks or baseline allowances were weakened.
  This unrelated field remains outside the authentication-only change.

## Evidence boundaries

Real anonymous development-provider sign-in and signup screens were inspected
and captured, including language changes, keyboard focus, required-field
validation, official logo count, actual button text color, visible input
borders, and absence of overlapping mobile navigation. No credentials were
submitted and no test emails were sent.

Synthetic browser fixtures import the actual application wrappers and
appearance definitions but replace Clerk widgets and the identity hook.
They cover account/access/loading/error/verification-required presentation,
long account content scrolling, action wiring, and quote/reservation safe
return URLs. They **do not** prove the real signed-in UserProfile layout or
hosted email-code verification, resend, password recovery, or security dialogs.
These authenticated/provider-controlled steps were unavailable without an
authorized account and approved email workflow. Shared appearance remains
applied to them; no enabled controls or methods were removed.

Screenshots are generated under the ignored
`generated-artifacts/clerk-branding/` directory. `live-*` images are real
anonymous provider evidence; `fixture-*` images are clearly synthetic.

## Off-app limits

In-app appearance does not change authentication email templates/senders,
provider dashboard branding, or Google/other third-party consent pages.
Those were not modified. Development-provider labels and the Replit preview
banner are not application brand marks and were left intact.
