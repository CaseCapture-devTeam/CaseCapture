# App-wide observability and traceability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan inline.

**Goal:** Connect browser sessions, offline activity, Google Drive, exports, and the API into one ordered issue timeline; enable Cloudflare Workers Logs, Traces, Issues, and source maps for server drill-down; deploy to staging only.

**Architecture:** Reuse CaseCapture's existing in-app Issues system and Drive recorder. Add a small shared diagnostic schema (session, trace, sequence, redacted events) stored locally and attached only to problem reports. Add Cloudflare `traceId`/`sessionId` correlation on every API request, with structured Worker logs and custom spans for critical operations. Surface the result in the existing Admin → Issues drawer.

**Tech Stack:** TypeScript, Hono, Cloudflare Workers, Wrangler, Dexie/IndexedDB, Zod, Vitest.

**Spec:** Approved in chat; staging-only; no new admin section; issue-only upload; no third-party SDK.

## Global Constraints

- Branch: `feat/observability`.
- Deploy only to staging (`casecapture-staging`): `npm run deploy:preview` if web changes, `npm run deploy:preview -- --worker-only` if API-only.
- No `deploy:prod`, `db:migrate:prod`, Pages `main`, or any `casecapture-preview`/`casecapture` production deployment.
- Patient data never leaves the device. No patient names, photos, case IDs, free text, tokens, raw URLs, or query strings in reports or logs.
- Automatic reports respect the existing privacy switch (`issueReportsEnabled`).
- Existing issue body/facts size limits (`ISSUE_FACTS_MAX_BYTES = 16 KB`, `ISSUE_BATCH_MAX = 10`) must not be exceeded by new timeline data.
- Cloudflare logs/traces/issues are 7-day retention; app reports are 30/90 days.
- Keep existing Admin → Issues page; only extend the report drawer.

## Review Focus

1. **Offline ordering across reloads:** events must remain in original order even when uploaded hours later or after app restart. `seq` must be monotonic per session, not dependent on device clock.
2. **No PII leak through new fields:** session IDs, trace IDs, route patterns, and error messages must survive scrubbing and not contain case/patient data.
3. **Server trace correlation on every API route:** every authenticated route (and public routes) must receive the client session/trace headers and return `X-Trace-Id`; WebSocket and direct Worker paths must not be missed.
4. **Cloudflare config must affect only staging:** top-level/production beta config is prepared but not deployed.
5. **Automatic reports must remain optional:** when disabled, only explicit manual reports collect data.

---

### Task 1: Staging Cloudflare observability baseline

**Files:**
- Modify: `apps/api/wrangler.jsonc:51-86` (`env.preview`)
- Test: existing API tests + manual `wrangler deploy --env preview --dry-run`

**Interfaces:**
- Consumes: none.
- Produces: `env.preview` with logs, invocation logs, traces, issues, source maps, and query redaction.

- [ ] **Step 1: Write failing assertion** — Add a small test that parses `apps/api/wrangler.jsonc` and expects `observability.traces.enabled` and `observability.issues.enabled` to be `true` in `env.preview`.
- [ ] **Step 2: Run test to verify it fails** — `npm test -- apps/api/src/config/wrangler.test.ts` or equivalent; expected FAIL.
- [ ] **Step 3: Update `env.preview` in `wrangler.jsonc`** — Add explicit logs, invocation logs, traces (head_sampling_rate 1), issues, source maps, and redactQueryString. Leave top-level name/entry/date unchanged.
- [ ] **Step 4: Verify test passes** — Run the new test and `npx wrangler deploy --env preview --dry-run`.
- [ ] **Step 5: Commit** — `git commit -m "chore(api): enable Cloudflare logs/traces/issues/source maps for staging"`.

---

### Task 2: Shared diagnostic schema and local session buffer

**Files:**
- Modify: `packages/shared/src/issues.ts`, `apps/web/src/features/issues/store.ts`, `apps/web/src/features/issues/collect.ts`, `apps/web/src/features/issues/reporting.ts`
- Create: `apps/web/src/features/diagnostics/session.ts`, `apps/web/src/features/diagnostics/buffer.ts`, `apps/web/src/features/diagnostics/buffer.test.ts`

**Interfaces:**
- Consumes: existing `IssueReportItem`, `IssueFactsSchema`, `QueuedReport`, `kvGet`, `kvSet`.
- Produces: `startSession`, `recordEvent`, `recordTrace`, `flushSessionToReport` functions; new optional `sessionId`, `traceId`, `journey` fields on reports.

- [ ] **Step 1: Write failing tests** — `buffer.test.ts`: start session, record events, verify order by `seq`, trim to size limit, attach to report, privacy-off leaves buffer empty.
- [ ] **Step 2: Run tests to verify they fail** — Expected FAIL.
- [ ] **Step 3: Implement session buffer** — UUID session per app session (persisted in sessionStorage + IndexedDB kv), `traceId` per operation, monotonic `seq`. Store events with name, screen pattern, status, duration, timestamp; trim oldest when near size limit; skip if `issueReportsEnabled` false.
- [ ] **Step 4: Verify tests pass** — `npm test -- apps/web/src/features/diagnostics/buffer.test.ts`.
- [ ] **Step 5: Wire into reporting** — Extend `IssueReportItem` with optional `sessionId`, `traceId`, `journey`; `submitReport` attaches recent buffer; scrub journey with existing `scrubDeep`; `userReport` uses same buffer; keep within 16 KB total.
- [ ] **Step 6: Commit** — `git commit -m "feat(issues): privacy-safe session buffer attached to problem reports"`.

---

### Task 3: Browser app-wide instrumentation

**Files:**
- Modify: `apps/web/src/features/auth/api.ts`, `apps/web/src/lib/globalErrors.ts`, `apps/web/src/ui/ErrorBoundary.tsx`, `apps/web/src/main.tsx`, `apps/web/src/features/sync/engine.ts`, `apps/web/src/features/export/generate.ts`, `apps/web/src/features/drive/lifecycle.ts`, `apps/web/src/features/drive/passReport.ts`, `apps/web/src/features/drive/collect.ts`/`reporting.ts`
- Create: `apps/web/src/features/diagnostics/router.ts`, `apps/web/src/features/diagnostics/criticalOps.ts`, `apps/web/src/features/diagnostics/diagnostics.test.ts`

**Interfaces:**
- Consumes: `recordEvent`, `recordTrace`, `flushSessionToReport` from Task 2; existing `RequestNote`, `PassReport`.
- Produces: `traceOp` helper; event records for auth, navigation, offline, sync, Drive, export, payments, app update, errors.

- [ ] **Step 1: Write failing tests** — diagnostics.test.ts: API send records serverTraceId, Drive pass preserves request order, global error records event, export failure records event, privacy-off no recording.
- [ ] **Step 2: Run tests to verify they fail** — Expected FAIL.
- [ ] **Step 3: Instrument central API client** — In `auth/api.ts` `send()`, add `X-Session-Id` and `X-Client-Trace-Id` headers, read response `X-Trace-Id`, include it in `RequestNote`; observer passes it to Drive recorder and issue tally.
- [ ] **Step 4: Instrument router and errors** — Add route-change events using route patterns; global unhandled rejections and ErrorBoundary report app error + event.
- [ ] **Step 5: Instrument critical workflows** — Wrap Drive pass lifecycle, sync engine flushes, export generate, app update, auth refresh/sign-in with `traceOp` events (start/end/error). Keep patient data out.
- [ ] **Step 6: Fix Drive request ordering** — Keep original `at` offsets and sequence in `requestFact`; display in order.
- [ ] **Step 7: Verify tests pass** — `npm test -- apps/web/src/features/diagnostics` plus relevant existing tests.
- [ ] **Step 8: Commit** — `git commit -m "feat(web): app-wide diagnostic events for browser, Drive, sync, exports, auth"`.

---

### Task 4: Worker app-wide instrumentation

**Files:**
- Modify: `apps/api/src/app.ts`, `apps/api/src/worker.ts`, `apps/api/src/scheduled.ts`, `apps/api/src/lib/errors.ts`
- Create: `apps/web/src/features/diagnostics/workerLogs.test.ts` (integration via worker dev), or rely on existing route tests.

**Interfaces:**
- Consumes: `tracing` from `cloudflare:workers`; headers `X-Session-Id`, `X-Client-Trace-Id` from Task 3.
- Produces: structured JSON request log with `sessionId`, `clientTraceId`, `userId`, `deviceId`, `build`, `route`, `status`, `durationMs`, `serverTraceId`; `X-Trace-Id` response header.

- [ ] **Step 1: Write failing test** — API route test asserts `X-Trace-Id` header exists and structured request log fields are present in captured logs.
- [ ] **Step 2: Run test to verify it fails** — Expected FAIL.
- [ ] **Step 3: Add Hono middleware** — After auth, set active span attributes `session.id`, `client.trace.id`, `user.id`, `device.id`, `app.build`, `route.pattern`; emit structured `console.log` with same fields; add `X-Trace-Id` response header.
- [ ] **Step 4: Cover bypass paths** — In `worker.ts`, add trace attributes and structured logs for `/v1/me/live` WebSocket upgrade and direct ASSETS fetch failures.
- [ ] **Step 5: Cover scheduled jobs** — In `scheduled.ts`, wrap each cron job with `tracing.enterSpan`, add `job.name`/`runId` attributes, log structured start/error/result.
- [ ] **Step 6: Preserve error stacks** — Keep `console.error(err)` for unexpected errors; record exception on active span.
- [ ] **Step 7: Verify tests pass** — `npm test -- apps/api/src/routes` plus `wrangler dev --env preview` sanity.
- [ ] **Step 8: Commit** — `git commit -m "feat(api): structured logs, trace IDs, and session correlation across all Worker routes"`.

---

### Task 5: Admin issue drawer timeline and acceptance

**Files:**
- Modify: `apps/web/src/features/admin/issues/GroupDrawer.tsx`, `packages/shared/src/issues.ts`, `apps/api/src/services/issuesOverview.ts`/`issues.ts` if needed for sample enrichment.
- Create: `apps/web/src/features/admin/issues/Timeline.tsx`, `apps/web/src/features/admin/issues/timeline.test.tsx`

**Interfaces:**
- Consumes: `IssueReportFull.facts.journey` from Task 2/3; server trace ID from Task 4.
- Produces: ordered event list component with copyable trace/session IDs.

- [ ] **Step 1: Write failing tests** — timeline.test.tsx: renders events in `seq` order, shows trace ID copy button, hides patient data.
- [ ] **Step 2: Run tests to verify they fail** — Expected FAIL.
- [ ] **Step 3: Build Timeline component** — Ordered list by `seq`; show event name, route/screen, status, duration, timestamp; button to copy trace/session ID; link hint for Cloudflare trace search.
- [ ] **Step 4: Integrate into GroupDrawer** — Add Timeline section below existing example/stages when `journey` present.
- [ ] **Step 5: Add saved-query helper** — Plain-language runbook snippet in docs (no code) for Cloudflare Query Builder.
- [ ] **Step 6: Verify tests pass** — `npm test -- apps/web/src/features/admin/issues`.
- [ ] **Step 7: Commit** — `git commit -m "feat(admin): session timeline and trace IDs in issue drawer"`.

---

### Task 6: Review, checks, and staging rollout via GitHub workflows

**Files:**
- Create/update: `docs/OBSERVABILITY.md` (owner runbook)

Do **not** deploy directly with Wrangler. Use the project's GitHub workflow gates instead.

- [ ] **Step 1: Final local verification** — `npm run typecheck && npm run lint && npm test`.
- [ ] **Step 2: Push branch** — `git push -u origin feat/observability`.
- [ ] **Step 3: Open PR to main convergence** — Create a PR from `feat/observability` into `chore/main-convergence`.
- [ ] **Step 4: Review agent** — Run `pr-sentinel` / `requesting-code-review` on the PR, address every comment, and re-push fixes.
- [ ] **Step 5: Watch checks on the PR** — Wait for the checks workflow on the open PR to pass. If it fails, fix the issue, push again, and re-watch.
- [ ] **Step 6: Merge to main convergence** — Once checks pass, merge `feat/observability` into `chore/main-convergence` and push the merge commit.
- [ ] **Step 7: Watch checks after merge** — Confirm the checks workflow triggered by the push to `chore/main-convergence` passes; fix and re-push if needed.
- [ ] **Step 8: Merge to staging** — Once `chore/main-convergence` checks pass, merge `chore/main-convergence` into `staging` and push.
- [ ] **Step 9: Watch deploy staging workflow** — Wait for the `deploy staging` workflow to complete successfully. If it fails, fix the issue, push to the relevant branch, and re-watch.
- [ ] **Step 10: Smoke tests on staging** — Open `https://staging.casecapture.pages.dev`, sign in, trigger a Drive sync, confirm Cloudflare Traces and Logs show `sessionId`, `clientTraceId`, `X-Trace-Id`.
- [ ] **Step 11: Failure scenario** — Force offline → edit case → fail Drive sync → reconnect → confirm issue report in admin with ordered timeline.
- [ ] **Step 12: Verify Cloudflare Issues** — Trigger server 500 in staging (e.g. invalid route input) and confirm grouping in dashboard.
- [ ] **Step 13: Commit runbook** — `git commit -m "docs(observability): owner investigation runbook"`.
