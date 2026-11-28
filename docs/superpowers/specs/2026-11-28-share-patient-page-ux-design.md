# Share-link and patient-page dialog UX fixes (#10)

## Intent
Make the share-link and patient-page dialogs less confusing and more respectful of patient privacy.

## Goals
1. The dentist always knows why the main action button is disabled.
2. A brand-new patient page does not offer an option that only makes sense for an existing page.
3. Free-text chief complaint is not shared publicly in Highlights unless the dentist explicitly chooses it.
4. The recharge dialog's main button does not jump when an amount is selected.

## Non-goals
- Redesign the whole sharing/patient-page flow.
- Change pricing, quotas, or encryption.

## Changes

### 1. Disabled main button hint
**Status:** Already resolved by the one-time patient-photo promise in `features/agreement/agreement.ts` (introduced 2026-11-24). The "My patient agreed" per-case checkbox described in the issue no longer exists; the button is enabled by default and the one-time promise is only asked when a face photo is about to be shared. No further UI change needed.

### 2. Hide "Use a link I already sent" for new pages
**Files:** `features/patientPage/PatientPageDialog.tsx`, possibly `features/patientPage/i18n.ts`

The "Use a link I already sent" option appears when the dentist is replacing an existing patient page. It should not appear when the case has no patient page yet.

**Approach chosen:** Gate the option on whether `c.patientPage` exists and has a link. This is existing case state; no new data needed.

### 3. Mask free-text Highlights by default
**Files:** `features/share/ShareDialog.tsx`, `features/chatPreview/model.ts` or wherever Highlights content is assembled

Highlights currently includes the chief complaint free-text. With the patient name hidden, the free text can still identify the patient or reveal sensitive details.

**Approach chosen:** Add a "Include free-text highlights" toggle in the Share dialog, default off. When off, the Highlights preview excludes typed/key-finding free-text entries but keeps structured findings (e.g., selected chips). The toggle state is local to the dialog; no persisted preference for now.

**Trade-off:** A persistent per-case or per-dentist preference would be nicer but is more code. We can add that later if dentists complain.

### 4. Reserve space in recharge dialog
**Files:** `features/billing/CheckoutDialog.tsx`

In the top-up amount step, selecting an amount reveals a "You get" / "includes bonus" box that pushes the "Continue to payment" button down.

**Approach chosen:** Render the "You get" box in a container with a fixed minimum height (or use `min-h`) so the button position is stable whether the box is empty or visible.

## Tests
- Add/update UI tests for ShareDialog and PatientPageDialog covering the disabled-button hint and the hidden old-link option.
- Add a test that Highlights free-text is excluded when the toggle is off and included when on.
- Add/update CheckoutDialog top-up test asserting the button does not shift (or that the "You get" container has reserved space).

## Risks
- Changing Highlights content may affect existing shared-link tests that assert on the rendered page. We should run the share test suite.
- The inline hint adds a new translated string; Arabic translation must be included.
