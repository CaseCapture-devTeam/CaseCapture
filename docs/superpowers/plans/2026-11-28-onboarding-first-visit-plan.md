# Onboarding and first-visit flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New dentists start in a sample case instead of the film; welcome questions wait until after the first export and appear one at a time; specialty and diagnosis suggestion lists stop reshuffling.

**Architecture:** A `/first-run` route creates/opens the sample and marks the story seen. `PublicOnly` sends fresh sign-ups there. `ProfileDialog` gates its prompts on a real export and staggers the notification step. Pure helpers pin the two orderings.

**Tech Stack:** React 18, TypeScript, react-router-dom, Dexie, Vitest.

**Spec:** GitHub issue CaseCapture-devTeam/CaseCapture#9 (owner chose: open a sample case immediately after sign-up).

## Global Constraints

- Do not auto-open the "How it works" film for a fresh sign-up; keep it a button/link.
- The sample case is not a real case: it must not count toward "first export".
- Suggestion chips must keep a fixed order across visits.
- Add a test for every logic change.

## Review Focus

- Registration that started from a picked specialty (`?sp=`): sample must use it.
- A dentist with cases elsewhere but none on this device: no sample-first hijack on ordinary sign-in.
- Sample export must not trigger the welcome questions.
- Answering the practice questions must not immediately stack the notification popup.
- A specialty removed from `recentSpecialties` must still sit after the main specialty in a fixed order.

---

### Task 1: Open a sample case after sign-up

**Files:**
- Modify: `apps/web/src/features/auth/AuthGate.tsx`
- Create: `apps/web/src/features/sample/FirstRun.tsx`
- Modify: `apps/web/src/main.tsx`
- Test: `apps/web/src/features/auth/AuthGate.ui.test.tsx`
- Test: `apps/web/src/features/sample/FirstRun.ui.test.tsx`

### Task 2: Defer welcome questions until after first export, one at a time

**Files:**
- Modify: `apps/web/src/features/profile/ProfileDialog.tsx`
- Test: `apps/web/src/features/profile/ProfileDialog.ui.test.tsx`

### Task 3: Stable new-case specialty order

**Files:**
- Create: `apps/web/src/features/cases/specialtyOrder.ts`
- Modify: `apps/web/src/features/cases/newCase.tsx`
- Test: `apps/web/src/features/cases/specialtyOrder.test.ts`

### Task 4: Stable diagnosis suggestion order

**Files:**
- Create: `apps/web/src/features/cases/editor/stableSuggestions.ts`
- Modify: `apps/web/src/features/cases/editor/ProblemList.tsx`
- Test: `apps/web/src/features/cases/editor/stableSuggestions.test.ts`

### Task 5: Verify and PR

- `npm run typecheck`, `npm test`, code-reviewer, merge into `chore/main-convergence`, close #9.
