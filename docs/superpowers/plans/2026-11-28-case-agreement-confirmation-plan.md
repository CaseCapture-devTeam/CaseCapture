# Per-case patient agreement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the one-time account promise with one confirmation popup per case, asked when personal content is shared and stored on the case.

**Architecture:** Pure signature helpers detect new face photos or patient-name changes. A shared `ensureAgreement(t, options)` asks once, records the time and signature on the case, and is reused by every share/export path. Sign-up promise is removed.

**Tech Stack:** React 18, TypeScript, Dexie, Vitest.

**Spec:** GitHub issue CaseCapture-devTeam/CaseCapture#22, owner decision 2026-11-24.

## Global Constraints

- No tick boxes in dialogs.
- Ask once per case; re-ask only when face photos or patient details change.
- Cancel sends nothing.
- Same wording in English and Arabic.
- Sample and no-face shares never ask.

## Tasks

1. Pure signature + personal-content rules with tests.
2. Shared `ensureAgreement` using case data with tests.
3. Update all call sites to pass case id / portfolio force.
4. Remove sign-up promise and update i18n + tests.
5. Verify, review, PR, close #22.
