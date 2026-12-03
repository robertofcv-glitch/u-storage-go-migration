# Challenge branches: publish-and-test checklist

This change remains inside **Commercial Overview → Configuración del reto → Personas y equipos**. It does not create warehouse locations, staff accounts, roles, addresses or invitations.

## After merging and publishing

No owner SQL, new database table or manual migration is required. The additive catalog is stored in the existing branch contest's JSON settings; older settings use the official branch list plus legitimate saved destinations.

1. Sign in with the **active superadmin** role and open the challenge configuration. Confirm the existing branches are available.
2. Find San Antonio and choose **Editar asignación**. Confirm the displayed origin is the membership you intended to edit. Select the correct destination yourself; nothing moves automatically.
3. Check the origin and destination, then use **Mover cuenta**. Do not use the separate second-branch exception for a transfer. Refresh and confirm the same account appears at the destination without another membership.
4. Confirm its qualifying activity appears under the destination in live standings and its individual recognition. For an already approved two-branch account, select the specific membership to move; the other membership must remain unchanged.
5. Only when a real new challenge team is needed, enter its approved name and use **Crear sucursal**. It is a challenge-only team, not a warehouse. Creation alone assigns nobody. Refresh before assigning someone to confirm the empty team remains available.
6. A name differing only in spacing, case or accents must direct you to the existing branch. A failed save must leave the account, destination and other local configuration drafts available to retry.
7. Open an existing saved ranking photo and confirm its standings are unchanged. Previously prepared/sent messages are not rewritten. Do **not** send a test or announcement as part of this check.
8. An ordinary staff role must not see or use the administrative configuration. Pablo's Anzures restriction, the named call-center roster and owner-only explicit two-branch exception remain in force.

Do not create throwaway live accounts or move a real account merely to test. Use only a genuine, approved destination when performing step 3. There is no branch deletion/merge action in this release.

## Isolated verification

Run `npm run test:contest-branches` and `npm run check`.

Verified on 2026-12-03: all four scoped contest files passed (11 tests); TypeScript and the platform dropdown audit passed.

The contest suite creates disposable synthetic databases with workspace credentials excluded and outbound disabled. It covers canonical destinations, San Antonio and ordinary replacement transfers, exact selected dual membership, repeated/no-op commands, unknown destinations, forged display names, staff/account/access checks, branch creation and normalized duplicates, concurrent creation/settings/roster writes, reload persistence, failed-save draft retention, and frozen photo/email evidence. Browser email requests in the pre-existing contest journey are intercepted locally; no provider receives them.

Browser evidence: [desktop](evidence/contest-branches/desktop.webp) · [phone](evidence/contest-branches/mobile.webp). The app's normal sign-in remains in place; signed-in configuration is exercised by the isolated browser harness, not by bypassing app authentication.
