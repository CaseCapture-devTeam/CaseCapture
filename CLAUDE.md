# CaseCapture — project rules for Claude

CaseCapture turns dental case photos + clinical notes into PowerPoint, PDF and an interactive web page,
tailored per dental specialty. The owner is a dentist with strong business experience and **no technical
background**.

**Source of truth for the current system:** `docs/discovery/` (business rules, domain model, architecture, and
area-specific guides). The old `docs/PLAN.md` and static architecture HTML have been removed.

## Working agreement (always follow)

1. **Explain decisions simply.** Every critical or technical decision goes to the owner as a short plain-language
   table: option → what it means for the business → recommendation. No jargon without a one-line explanation.
2. **Production quality only.** Typed code, tests, accessible & responsive UI (phone/tablet/desktop), English + Arabic
   (RTL), light + dark. Use the `ui-ux-pro-max` skill (and `craft`) for any UI work; follow
   `design-system/casecapture/DECISIONS.md` over the generated `MASTER.md` where they differ.
3. **Model strategy.** Big requests: plan first (plan mode, Opus) and get approval. Small requests: think with Opus,
   implement with a **Sonnet** sub-agent (`Agent` tool, `model: "sonnet"`), then review the diff with Opus before
   reporting.
4. **Git.** Claude owns the repo. Never commit to `main` directly (except the initial baseline). One branch per request:
   `feat/…`, `fix/…`, `chore/…`, `docs/…`. Conventional commit messages (`feat(auth): …`). **Merge to `main` only when
   the owner says so after manually testing.** Give the owner a plain-language test checklist per branch.
5. **Ask with pop-up choices.** Whenever the owner's answer is needed, use the AskUserQuestion pop-up with clear
   options (recommended first) — never open-ended questions in plain text.
6. **Usage limit.** Check usage regularly and stop at a clean point before 80% of the 5-hour limit.
7. **Privacy principle.** Patient data (names, photos, clinical notes) never goes to our server in readable form — only to the
   dentist's device and their own backup provider (Google Drive). The server stores accounts, subscriptions,
   payments and anonymous usage stats only. The one exception is "Share a link": it keeps an **encrypted** copy of the shared
   case page that we cannot read (the key is only in the link) until the link dies or the dentist removes it. A second, stated exception
   concerns **payment screenshots only** (a dentist's InstaPay / Vodafone Cash confirmation, never patient data): an AI service
   (Cloudflare Workers AI, or Anthropic if the owner chooses it) reads it on our server to confirm the payment, and the picture is kept
   readable for the owner's review. The paragraph for the Privacy page is in `docs/privacy-receipt-ai-paragraph.md`.
   A third, stated way is the **instant mirror** between a dentist's own devices: small changes of a case (ticks, text) pass through our live line
   **locked on the sending device with the dentist's account key**; the live line only relays the locked text to that account's other open devices,
   we cannot read it, and we do not keep it (no storage, no log, never in an address). Google Drive stays the store. The paragraph for the Privacy page is in
   `docs/privacy-instant-mirror-paragraph.md`.
   A fourth, stated exception is the **public portfolio** (a dentist's page at `/dr/<handle>`, opened after 10 finished cases): the pictures
   (before / after, at most 4 per case) and the plain-words highlights (a short title, the plan, what was done, month and year) of the finished cases the
   dentist chose are kept **readable** on our server, so anyone with the address can see them. If the dentist also switches on "Show my patient rating" (off by default), the page carries an **overall patient rating and patient-approved comments, without names**: two numbers (the average and the patient count, only from 5 patients on) that the dentist's device works out from the locked ratings, and the few words a patient ticked "the doctor may show my words on their public page, without my name" for and the dentist chose (a month and year only; shortened at most, never rewritten). It is the dentist's own choice, each case needs the tick
   "The patient agreed to show this case in public" (its time is stored), the patient's name, age, date of birth, file number, phone and notes never leave the
   device, and everything is removed at once when the dentist takes a case or the page down or deletes the account. The paragraph for the Privacy page is in
   `docs/privacy-portfolio-paragraph.md`.
   A fifth, stated way is the app's own **problem reports** (on by default, one switch in Settings → Data → Privacy): when something goes wrong (a slow or failed sync, a broken screen, a failed update or video) the app sends numbers, the kind of problem, its own scrubbed error words, the device type, the app version and the account id, plus Cloudflare's country, region, internet provider and data center for the request (never an IP address), and never a patient's name, a photo, a case, a note or a Google e-mail; they are kept 30 days (a dentist's own "Report a problem", 90) and removed with the account, and the paragraph for the Privacy page is in `docs/privacy-issue-reports-paragraph.md`.
   A sixth, stated way is the **patient page that brings patients back**: what a patient taps on their page ("I will come", "I feel fine", "Please call me", a star rating, a private note) is **locked on the patient's phone with the dentist's account key**; our server keeps only the locked text, the page's random id and the time (we cannot read it; 180 days). Patient answers are locked with the dentist's account key (a patient's own tick "may show my words" travels inside the same lock); the patient's phone push address is kept per page and removed with the page. A push to a patient or to the dentist carries no word about the patient, and which patients are due is decided on the dentist's device. The paragraph for the Privacy page is in `docs/privacy-patient-reminders-paragraph.md`.
   A seventh, stated way is **photo sorting**: a short numeric fingerprint of a photo (never the photo) with its kind and specialty is sent so the shared sorter learns; it carries no patient data, can be switched off in Settings, and is removed with the account. The paragraph for the Privacy page is in `docs/privacy-photo-sorter-paragraph.md`.
   An eighth, stated way is **chat link previews**: so that a chat app (WhatsApp, Telegram, iMessage ...) can show a card when a shared-case link or a patient-page link is pasted, the title (specialty, case type, the dentist's name), an optional patient **first name** the dentist switched on, and an optional **teeth-only photo** the dentist picked with the patient's tick (never a face) are kept **readable** on our server for the life of the link (a few text columns of the link's own row, migration 0056, and one small card picture in the file store); nothing else about the patient; removed with the link (stopped, ended, replaced) or when the dentist unticks the photo (a backstop expiry of 100 days covers a deleted account). A chat app's look at a link never counts as an open. The paragraph for the Privacy page is in `docs/privacy-chat-preview-paragraph.md`.

8. **What's new.** There is no "What's new" list inside the app any more (anyone could copy it). A big feature a dentist should
   learn about gets a scene in the "How it works" story (`apps/web/src/features/howItWorks`, bump the story version; team-only
   things are marked team-only). Small changes are only recorded in that round's checklist under `docs/`.

## Stack

- `apps/web` — React 18 + TypeScript + Vite PWA, Tailwind v4 tokens (`src/styles/index.css`), Radix UI, Dexie
  (IndexedDB), i18next (en/ar). Offline-first; heavy engines (pptxgenjs, pdf-lib, tesseract) are lazy-loaded.
- `apps/api` — Node + TypeScript, Hono, Drizzle on SQLite (Cloudflare D1 in production; a libsql file in development and tests), Zod validation. There are no interactive transactions: every multi-step write goes through one guarded batch (see `apps/api/src/db/atomic.ts`).
- `packages/shared` — Zod schemas, types, licence/quota logic, API client, sync engine core.
- `legacy/` — the v1 single-file prototype (reference only, never edit).

## Conventions

- Colours/spacing only from tokens in `src/styles/index.css`; logical CSS (`ms-/me-/start-/end-`) for RTL.
- No emoji icons in UI (Lucide icons). 44px minimum touch targets. Every async surface has loading/empty/error states.
- Motion: never read `prefers-reduced-motion` / `useReducedMotion` directly; use `features/motion` (`useMotionMode`, modes full / gentle / off). The owner's phones report "less motion", so every animation needs a gentle mode that still moves; only the in-app setting "Off" freezes it (a guard test enforces this).
- Money as integer piasters; times in UTC; local (on-device) ids are 12-character random strings, server ids are UUIDs; every DB change through a migration.
- Commands (from repo root): `npm run dev`, `npm run build`, `npm test`, `npm run typecheck`, `npm run lint`.
  The web tests use half the cores by default (`VITEST_MAX_WORKERS=<n> npm test` overrides it, e.g. 2 on a busy machine); test time limits are 15 s (`apps/web/vite.config.ts`).
