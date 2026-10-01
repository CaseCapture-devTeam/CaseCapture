# Branch 9 progress: remove plans/packs + support chat

Branch: `feat/support-chat` (nothing committed by the agent; the parent/owner commits).

**STATE: both parts DONE and verified** (api 362 tests, web 490, shared 126; typecheck clean; eslint 0 errors; `vite build` OK).
Not done / not checked: see "Open items" at the bottom.

## Part A - Remove plans and packs (soft delete)  -- DONE

- [x] Migration `0002_plans_packs_soft_delete.sql` (`removed_at` on `plans` and `packs`)
- [x] `DELETE /v1/admin/plans/:code`, `DELETE /v1/admin/packs/:code` (perm `plans.edit`, audit `plan.removed` / `pack.removed` with name snapshot, 409 `has_pending_requests`)
- [x] Hidden from: `/v1/plans`, admin lists, `/admin/content/plans`, grant plan, buying (a guard inside the payment-request batch also stops a purchase that races with the removal)
- [x] Removed code cannot be reused (422 field error `code` = `code_removed`)
- [x] History (subscriptions, payment requests) still shows names (joins by id, no removed filter); subscribers keep working
- [x] Admin UI: Remove button (Trash2, danger) on every plan card and pack row + confirm dialog, EN+AR, console error label `has_pending_requests`
- [x] Tests: `apps/api/src/routes/planRemoval.test.ts`, permission matrix rows `plans.remove`, `packs.remove`

## Part B - Support chat  -- DONE

### Shared + server
- [x] Migration `0003_support_chat.sql`: `support_threads`, `support_messages` (+ adds `support.reply` to the stored manager/support role rows)
- [x] Permission `support.reply` (owner, manager, support); settings `support.chat` = `{enabled, hours:{days,from,to}, tz, replyMinutes}` (shared Zod, old rows get defaults)
- [x] Shared `support.ts` (schemas, DTOs, hours/clock/time-of-day logic, poll constants) and `supportBot.ts` (all bot copy EN+AR, used by the server AND the app)
- [x] Dentist API (auth, rate limited, `Cache-Control: no-store`): `GET /v1/support?after&markRead&lang`, `POST /v1/support/messages`, `POST /v1/support/quick`, `GET /v1/support/summary`
- [x] Console API (`support.reply`): `GET /v1/admin/support/summary|threads|threads/:id`, `POST .../threads/:id/messages|status`; audit only `support.resolved` / `support.reopened`
- [x] Tests: `apps/api/src/routes/support.test.ts` (idempotent send, greeting once, follow-up once, quick answers from seeded states, permission matrix for every role, unread counters, races), `packages/shared/src/support.test.ts`

### Dentist UI (apps/web/src/features/support)
- [x] Floating bubble (56px, unread count) above the phone tab bar; hidden in the case editor on phones; "Support" entry in the rail and the menu drawer; "Need help?" card in Settings
- [x] Panel: full screen on phones, anchored card from `sm` up (non-modal there), local greeting + chips before the first message, typing dots 600-1200 ms before each automatic message, staff/bot labels, day separators, sending/failed/retry, offline state with WhatsApp, privacy notice, counter near 2000, Enter/Shift+Enter, role=log, Esc, focus returns to the bubble, reduced motion, RTL
- [x] Polling: 4 s active, 15 s after 2 idle minutes, paused when hidden, backs off on errors; closed chat checks `summary` every 60 s; state is reset when the account changes
- [x] Tests: `logic.test.ts` (poll rhythm, reveal delay, merge, grouping, send rules), `support.ui.test.tsx`

### Owner Console UI
- [x] Nav item "Support inbox" (MessageCircle, Business group, `support.reply`) with unread badge (summary every 15 s), `(n)` in the tab title, optional WebAudio beep (toggle remembered, only after a click/key)
- [x] `/admin/support/:id?`: two panes on wide screens, list -> thread with back button on phones; filters All/Unread/Needs you/Resolved + search; thread header (plan, phone, WhatsApp, link to the user page, Resolve/Reopen); 8 canned replies (EN/AR, `{name}`), language guess; loading/empty/error states
- [x] Settings -> Support: chat on/off, working days, from/to, reply minutes, time zone
- [x] Tests: `features/admin/supportLogic.test.ts`, dynamic-key test extended

## Design decisions (for the owner)
- **Polling, not websockets.** The open chat asks every ~4 s; later this can be upgraded to push (Cloudflare Durable Objects + WebSocket) without changing the screens (the store's `receive()` is the single entry point for new messages).
- **Bot messages are stored in the language of the dentist's screen at that moment** (the app sends `lang`); they are real rows, so staff see exactly what the dentist saw.
- **Follow-up ("we're on it")** is created lazily by the dentist's own poll (no scheduler), once per unanswered message; a staff reply or a real assistant answer cancels it. The greeting and the "talk to a person" hand-off note do not count as answers.
- **Hours only change wording** (expected reply vs "first thing in the morning"); dentists can write at any hour.
- Staff replying does not change the thread status; Resolve/Reopen are explicit (and audited).
- "Notify staff" for "talk to a person" = the thread flips to "Needs you", the console badge and tab title update within 15 s. No email is sent (not requested).

## Open items / not done
- Not checked against a real logged-in app session (no test account was created). The UI was checked with a temporary mock harness in the browser pane (phone, desktop, Arabic, console list + thread); the harness files were deleted.
- Dark mode of the chat was not visually checked (it uses only theme tokens).
- Rate limiter for the chat endpoints is the existing in-memory one (per Worker isolate), like the other endpoints.
- Preview/production D1: run `wrangler d1 migrations apply` for `0002` and `0003` before deploying.

## Part 2b - Screenshots in the chat
### Server + shared  -- DONE
- [x] Migration `0004_support_attachments` (table `support_attachments`, `support_threads.resolved_at`); the `meta` column already existed on messages (context is stored as `{context:{...}}`)
- [x] Shared: `supportContextSchema` (strict, path letters/slashes/hyphens only), `supportImageFieldsSchema`, DTO `attachment?` + `meta?`, `previewImage` on inbox items
- [x] `POST /v1/support/messages` accepts multipart (`body`, `clientId`, `lang`, `meta`, `image`); JPEG/PNG by magic bytes, at most 1.5 MB, 10 per day (429 `image_limit`), idempotent by clientId; 2 MB body limit for multipart only
- [x] `GET /v1/support/attachments/:id` (owner of the thread) and `GET /v1/admin/support/attachments/:id` (`support.reply`), `private, no-store`, nosniff, inline
- [x] Retention: pictures of threads resolved 30+ days ago are deleted lazily (dentist poll and inbox list)
- [x] Tests: `routes/supportImages.test.ts` + permission matrix row in `support.test.ts`
### Web  -- NOT DONE YET
- [x] `html2canvas-pro` added; lazy `import()` only when capturing (own chunk, not in the main bundle)
- [x] `features/support/screenshot.ts`: one capture, two copies (hidden: photos pixelated + names covered on the picture; real screen), `downscale` (1600 px, JPEG, under 1.5 MB), pure helpers with tests; `data-patient-photo` / `data-patient-field` tags added to PhotosStep, PhotoStrip (Editor), CaseCard/CaseRow, Lightbox, Dashboard title, PatientStep, Editor header
- [x] Composer: "Capture this screen" + "Attach a picture"; in-panel preview (privacy switch ON by default for captures, reminder for attached pictures, note, Send / Retake / Cancel); sending/failed/retry like text; tap to enlarge with the Lightbox (now works above the phone chat); friendly fallback if capture fails; EN + AR
- [x] Owner Console: picture thumbnail (authed download, object URLs revoked), context line, "Photo" label in the inbox list
- [x] Tests: `screenshot.test.ts`, `Preview.ui.test.tsx`; web/api/shared test suites, typecheck, lint (0 errors) and one vite build pass
- Not done: not checked in a real browser (no browser run was requested); the capture result on iOS Safari and with nested scrolling lists is untested; apply D1 migration `0004` to preview/prod before deploying.
