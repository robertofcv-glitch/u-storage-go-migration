# Password recovery and code sign-in

## Account types and entry points

- **Customers:** `/login` redirects to `/sign-in`; quote-specific email verification remains at `/quote-access`.
- **Movers:** `/mover` opens the same managed sign-in with the existing onboarding return context. Existing accounts continue to their permitted Mover workspace through the shared authenticated redirect.
- **Administrators:** administrator entry and existing-account invitation links use the same managed sign-in. Invitation context remains server-held and is not replaced by password recovery.

All three use Clerk's native sign-in rather than separate reset systems. The
shared sign-in page now exposes keyboard-accessible Spanish/English recovery
guidance, including the distinction between resetting a password and signing in
with a code. It does not collect passwords or recovery codes itself.

## Which option to use

| Account configuration | Recovery/access option |
| --- | --- |
| Password enabled | Enter the account email, continue to Clerk's password step, then use its native forgot-password action. Clerk handles recovery verification and the new password. |
| Email-code sign-in offered | Use the offered email code to sign in. This does not reset or add a password and does not bypass required MFA. |
| Google sign-in | Recover the Google account with Google. Do not create another platform identity to get around account recovery. |

Available factors remain controlled by the provider and the account's policy.
This work does not enable another factor, weaken verification/MFA, or grant
staff, Mover, customer quote, or company authority.

## Verification evidence

- Native anonymous sign-in renders in the application. It initially asks for
  an email; native password/reset steps are account-dependent.
- The application/provider-boundary browser fixture covers Spanish/English,
  mobile width and keyboard disclosure, preserved customer/Mover/admin return
  destinations, and nested recovery/first-factor/second-factor routes remaining
  delegated to the same native component. The provider component is mocked in
  that fixture; it does **not** prove Clerk's hosted reset controls.
- Existing authenticated redirect fixtures cover customer, Mover, restricted
  administrator and superadmin destinations, identity loading/failure, and
  administrator invitation returns.
- Isolated authentication integration checks keep old password/reset APIs
  retired, deny unverified/revoked sessions, and prevent ordinary sign-in from
  granting administrator privileges.
- Quote-access integration checks verify bounded identity preparation, reuse of
  existing provider identities without modification, throttling and generic
  bilingual failures. Shared code-error checks cover invalid, expired, reused
  and throttled codes.
- The quote verification implementation only activates a completed provider
  session; an additional-factor requirement stays blocked rather than being
  treated as successful verification.

## Provider verification limits

No approved recovery-recipient/test-account list was supplied. No real reset
email was requested, no real code was submitted, and no provider password,
identity, session policy or MFA setting was changed. Existing approval for
administrator invitation delivery is not approval to send recovery emails to
arbitrary recipients.

Hosted reset-option visibility, recovery email delivery, rejected/expired reset
codes, successful new-password login and actual passwordless sign-in remain
provider checks requiring explicitly approved synthetic accounts. These are not
certified by the mocked browser or isolated backend results above. Separate
browser-engine checks should cover native recovery in Safari and Firefox.
