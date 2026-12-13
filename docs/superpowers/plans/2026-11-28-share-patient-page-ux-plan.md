# Share-link and patient-page dialog UX fixes (#10) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix four UX problems in the share-link, patient-page, and recharge dialogs.

**Architecture:** Add small, local UI states and conditional rendering; no new data models or server calls. Each fix is isolated to its dialog component.

**Tech Stack:** React, TypeScript, Tailwind v4, Radix Dialog, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-share-patient-page-ux-design.md`

## Global Constraints
- Follow existing file and component patterns in `features/share`, `features/patientPage`, and `features/billing`.
- Add Arabic translations for every new user-facing string.
- Keep touch targets at least 44 px.
- No hard-coded colors or spacing; use design tokens.

## Review Focus
- Disabled button hint is visible and accurate when the agreement checkbox is unchecked.
- "Use a link I already sent" does not appear for a case with no existing patient page.
- Highlights free-text toggle defaults to off and actually excludes free-text from the share preview.
- Recharge dialog button does not shift vertically when an amount is selected.

---

### Task 1: Disabled main button hint — already resolved

The "My patient agreed" per-case checkbox no longer exists; it was replaced by a one-time account promise in `features/agreement/agreement.ts`. The primary button is enabled by default, so no disabled-state hint is needed. This task is skipped.

---

### Task 1: Hide "Use a link I already sent" for new patient pages

**Files:**
- Modify: `apps/web/src/features/patientPage/PatientPageDialog.tsx`
- Test: `apps/web/src/features/patientPage/PatientPageDialog.oneLink.ui.test.tsx`

**Interfaces:**
- Consumes: `c.patientPage` from the case record.
- Produces: conditional rendering of the existing "Use a link I already sent" button.

- [ ] **Step 1: Add failing test**
  - In `PatientPageDialog.oneLink.ui.test.tsx`: open dialog on a case with no `patientPage`, assert the button is absent.

- [ ] **Step 2: Gate the button on existing page**
  - Wrap the "Use a link I already sent" button in a check for an existing patient page link (e.g., `c.patientPage?.link` or `c.patientPage?.id`).

- [ ] **Step 3: Run tests**
  - `npx vitest run src/features/patientPage/PatientPageDialog.oneLink.ui.test.tsx`
  - Expected: PASS

- [ ] **Step 4: Commit**
  - `git commit -m "fix(patientPage): only offer existing-link option when a page exists (#10)"`

---

### Task 2: Mask free-text Highlights by default

**Files:**
- Modify: `apps/web/src/features/share/ShareDialog.tsx`
- Modify: `apps/web/src/features/chatPreview/model.ts` (or wherever Highlights content is built)
- Modify: `apps/web/src/i18n/en.ts`, `apps/web/src/i18n/ar.ts`
- Test: `apps/web/src/features/share/ShareDialog.ui.test.tsx`

**Interfaces:**
- Consumes: case findings/key findings, current share scope.
- Produces: a boolean toggle state and a filtered Highlights preview.

- [ ] **Step 1: Add failing test**
  - Create a case with a typed key finding / chief complaint. Open ShareDialog, choose Highlights, assert free-text is not in the preview by default. Toggle on, assert it appears.

- [ ] **Step 2: Add toggle state and translation**
  - Add local state `includeFreeText` default `false`.
  - Add translation key `share.includeFreeText` in en/ar.

- [ ] **Step 3: Filter Highlights content**
  - Identify where Highlights content is assembled (likely in `chatPreview/model.ts` or `build.ts`). Pass `includeFreeText` and exclude typed/key-finding text when false.

- [ ] **Step 4: Render toggle in ShareDialog**
  - Add a `CheckRow` or `Switch` in the Highlights section, bound to `includeFreeText`.

- [ ] **Step 5: Run tests**
  - `npx vitest run src/features/share/ShareDialog.ui.test.tsx`
  - Expected: PASS

- [ ] **Step 6: Commit**
  - `git commit -m "fix(share): hide free-text highlights by default, toggle to include (#10)"`

---

### Task 3: Reserve space for "You get" box in recharge dialog

**Files:**
- Modify: `apps/web/src/features/billing/CheckoutDialog.tsx`
- Test: `apps/web/src/features/billing/checkoutTopupBonus.ui.test.tsx`

**Interfaces:**
- Consumes: selected top-up amount and bonus calculation.
- Produces: stable layout with reserved vertical space.

- [ ] **Step 1: Add failing test**
  - In `checkoutTopupBonus.ui.test.tsx`: select an amount, assert the "Continue to payment" button's vertical position does not change (or assert the "You get" container has a minimum height).

- [ ] **Step 2: Reserve space**
  - Wrap the "You get" / bonus box in a container with `min-h` sufficient for the tallest content, or use a layout that reserves the space (e.g., always render the container and only populate it).

- [ ] **Step 3: Run tests**
  - `npx vitest run src/features/billing/checkoutTopupBonus.ui.test.tsx`
  - Expected: PASS

- [ ] **Step 4: Commit**
  - `git commit -m "fix(billing): reserve space for recharge bonus so button stays put (#10)"`

---

### Task 4: Final verification and PR

- [ ] **Step 1: Run full web typecheck**
  - `npm run typecheck`
  - Expected: PASS

- [ ] **Step 2: Run affected test suites**
  - `npx vitest run src/features/share src/features/patientPage src/features/billing`
  - Expected: PASS

- [ ] **Step 3: Push branch and open PR**
  - Push `fix/issue-10-share-patient-page-ux`.
  - Open PR into `chore/main-convergence`.
