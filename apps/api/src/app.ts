import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { CHAT_PREVIEW_IMAGE_B64_MAX, LIBRARY_MAX_BYTES, PATIENT_PAGE_MAX_BYTES, SHARE_ASK_BOX_MAX, SHARE_MAX_BYTES, SHARE_PDF_MAX_BYTES, TEAM_BLOB_MAX_BYTES, TEAM_BODY_MAX_BYTES } from '@casecapture/shared';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { Mailer } from './services/mailer.js';
import type { FileStorage } from './services/files.js';
import { MemoryCache, type JsonCache } from './services/cache.js';
import { ApiError, sendError } from './lib/errors.js';
import { createAuthRoutes } from './routes/auth.js';
import { createBillingRoutes } from './routes/billing.js';
import { createAdminRoutes } from './routes/admin.js';
import { createMeRoutes } from './routes/me.js';
import { createLiveRoutes } from './routes/live.js';
import { createPushRoutes } from './routes/push.js';
import { createSyncRoutes } from './routes/sync.js';
import { createChargesRoutes } from './routes/charges.js';
import { createDriveRoutes } from './routes/drive.js';
import { createPortfolioRoutes } from './routes/portfolio.js';
import { createIssueRoutes, ISSUES_BODY_MAX } from './routes/issues.js';
import { createSorterRoutes, SORTER_BODY_MAX } from './routes/sorter.js';
import { createShareRoutes } from './routes/share.js';
import { createPatientAnswerRoutes } from './routes/patientAnswers.js';
import { createPatientPageRoutes } from './routes/patientPages.js';
import { createDentistRoutes } from './routes/dentists.js';
import { createTeamCaseRoutes } from './routes/teamCases.js';
import { createTeamLinkRoutes } from './routes/teamLinks.js';
import { createPublicRoutes } from './routes/public.js';
import { createContentRoutes } from './routes/content.js';
import { createSupportRoutes } from './routes/support.js';
import { createAnnouncementRoutes } from './routes/announcements.js';
import { createPushDispatcher } from './services/pushNotify.js';
import { pushOutboxMiddleware } from './services/pushOutbox.js';
import { createNudgeDispatcher, nudgeOutboxMiddleware, type LineNamespaceLike } from './services/live.js';
import { UsageCollector, meterMiddleware } from './services/meter.js';
import type { ReceiptReader, ReceiptReaderSource } from './services/receiptReader/types.js';
import { setTraceContext } from './lib/tracing.js';
import { routePattern } from './lib/routePattern.js';
import { getAuth } from './lib/authMiddleware.js';

export interface AppDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  /** Where receipt uploads are kept (local folder now, Cloudflare R2 later). */
  storage: FileStorage;
  /** Short-lived cache for computed answers (Cloudflare KV on Workers). Optional: each app falls back to its own memory cache. */
  cache?: JsonCache;
  /** Injected clock (ms epoch), so tests can control time. Defaults to Date.now. */
  now: () => number;
  /** Outgoing HTTP calls to other services (Google's token endpoint). Defaults to the global fetch; tests replace it. */
  fetch?: typeof fetch;
  /**
   * Hand a task that must finish AFTER the answer was sent (the phone notifications) to the runtime. The Worker normally leaves this unset: routes then use the request's
   * own `ctx.waitUntil`; on Node (no execution context) the task just runs on in the background. Tests set it to wait for the task. The task never rejects.
   */
  defer?: (task: Promise<unknown>) => void;
  /**
   * The live line: the Durable Object namespace that holds each account's open WebSockets (Cloudflare binding ACCOUNT_LINE). Missing on Node and in most tests:
   * then nudges are not sent and the line cannot be opened. Tests give a fake one (services/live.ts).
   */
  line?: LineNamespaceLike;
  /**
   * The database the usage meter writes its flushes with: the same database but WITHOUT the usage hook (the Worker passes one), so the flush does not meter itself.
   * Defaults to `db`. Only used when `config.METER_ENABLED` is on.
   */
  meterDb?: Db;
  /** Tests only: the meter's tally, so a test can flush it by hand. Without it the app makes its own when the meter is switched on. */
  meter?: UsageCollector;
  /** Tests only: ONE reader that answers for every choice but "off" (a fake; the tests never call a real AI provider). */
  receiptReader?: ReceiptReader;
  /** The readers the Worker can build (Cloudflare AI, Anthropic), by the owner's choice in Settings -> Payments. undefined = none. */
  receiptReaders?: ReceiptReaderSource;
  /** Tests only: let a fake push service live on a private name (a real push endpoint must be a public https address). */
  allowPrivatePushEndpoints?: boolean;
}

/** `PUT /v1/patient-pages/<id>`. */
const PATIENT_PAGE_PATH_RE = /^\/v1\/patient-pages\/[^/]+$/;
/** `PUT /v1/share/<id>`: the dentist's updated copy of the page (as big as a new page); `PUT /v1/share/<id>/pdf`: the viewer's PDF. */
const SHARE_UPDATE_PATH_RE = /^\/v1\/share\/[^/]+$/;
const SHARE_PDF_PATH_RE = /^\/v1\/share\/[^/]+\/pdf$/;
/** `PUT /v1/share/<id>/preview` and `PUT /v1/patient-pages/<id>/preview`: the chat-link-preview record with its card picture (a JPEG of at most 200 KB as base64, plus a little text). */
const PREVIEW_PATH_RE = /^\/v1\/(?:share|patient-pages)\/[^/]+\/preview$/;
/** `POST /v1/public/share/<id>/ask`: a viewer's locked question. */
const SHARE_ASK_PATH_RE = /^\/v1\/public\/share\/[^/]+\/ask$/;

/** `PUT /v1/team-cases/<id>/body` and `POST /v1/team-cases/<id>/blobs`: the encrypted case body and one encrypted photo. */
const TEAM_BODY_PATH_RE = /^\/v1\/team-cases\/[^/]+\/body$/;
const TEAM_BLOB_PATH_RE = /^\/v1\/(?:team-cases|team-link)\/[^/]+\/blobs$/;

/** `/v1/public/share/<id>/visit` and `/v1/public/share/<id>/beacon`. */
const SHARE_VISIT_PATH_RE = /^\/v1\/public\/share\/[^/]+\/(visit|beacon)$/;

export function createApp(given: AppDeps): Hono {
  // One cache for the whole app (the live-campaign list written by the console and read by sync must be the same object).
  const deps: AppDeps = { ...given, cache: given.cache ?? new MemoryCache(given.now) };
  const app = new Hono();

  // Cloudflare's own facts about the request (`request.cf`: country, internet provider, data center) are kept aside at once, before any middleware (the body limit) may rebuild the request.
  app.use('*', async (c, next) => {
    const cf = (c.req.raw as unknown as { cf?: unknown }).cf;
    if (cf && typeof cf === 'object') (c.set as (key: string, value: unknown) => void)('cf', cf);
    await next();
  });

  // The usage meter comes FIRST so it sees the whole request (and its answer) and every database and file-store operation after it. Off in the tests unless a test switches it on.
  if (deps.config.METER_ENABLED || deps.meter) {
    const collector = deps.meter ?? new UsageCollector({ db: deps.meterDb ?? deps.db, now: deps.now });
    app.use('*', meterMiddleware(collector, { now: deps.now, defer: deps.defer }));
  }

  // Public images (the payment QR) are shown by the web app from another origin, so they may be embedded cross-origin.
  const contentSecurityPolicy = {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'", 'https:', 'wss:'],
    mediaSrc: ["'self'", 'blob:'],
    workerSrc: ["'self'", 'blob:'],
    frameAncestors: ["'none'"],
    formAction: ["'self'"],
    upgradeInsecureRequests: [],
  };
  const secure = secureHeaders({ contentSecurityPolicy });
  const securePublicAsset = secureHeaders({ crossOriginResourcePolicy: 'cross-origin', contentSecurityPolicy });
  app.use('*', (c, next) => (c.req.path.startsWith('/v1/public/files/') || (c.req.path.startsWith('/v1/public/portfolio/') && c.req.path.includes('/pic/')) || (c.req.path.startsWith('/v1/public/') && c.req.path.endsWith('/preview.jpg')) ? securePublicAsset(c, next) : secure(c, next)));
  app.use(
    '*',
    cors({
      origin: deps.config.WEB_ORIGIN,
      credentials: true,
      // X-Charge-For: the case whose patient page was paid for (POST /v1/patient-pages). X-Team-Device: the asking device of a team case (its id picks the box in the answer). X-CC-Auth: our own app marks its calls to the sign-in cookie's routes; it forces a pre-flight only our origin passes. If-Match / If-None-Match: the library file's save-check and "not changed" answer. ETag must be readable from another origin (the dev server).
      allowHeaders: ['Content-Type', 'Authorization', 'If-Match', 'If-None-Match', 'X-Charge-For', 'X-Team-Device', 'X-CC-Auth'],
      exposeHeaders: ['ETag', 'X-Share-Id', 'X-Share-Pw', 'X-Share-Pdf', 'X-Page-Rev', 'X-Trace-Id'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  const defaultBodyLimit = bodyLimit({ maxSize: 100 * 1024 });
  const syncBodyLimit = bodyLimit({ maxSize: 256 * 1024 });
  // A receipt is at most 8 MB; allow a little extra for the other form fields. This route only.
  const paymentBodyLimit = bodyLimit({ maxSize: 9 * 1024 * 1024 });
  // The payment QR image is at most 2 MB. This route only.
  const qrBodyLimit = bodyLimit({ maxSize: 3 * 1024 * 1024 });
  // The Terms and Privacy texts can be long (4 texts of up to 50,000 characters, Arabic takes more bytes). This route only.
  const legalBodyLimit = bodyLimit({ maxSize: 1024 * 1024 });
  // The content document (every specialty with all its chips) is far bigger than an ordinary request. These routes only.
  const contentBodyLimit = bodyLimit({ maxSize: 2 * 1024 * 1024 });
  // A support message may carry one picture (at most 1.5 MB) plus a few small fields. Plain JSON messages keep the default limit.
  const supportImageBodyLimit = bodyLimit({ maxSize: 2 * 1024 * 1024 });
  // Preferences are a few short values (4 KB); the clinic logo is a small PNG (256 KB at most, plus a little slack). These routes only.
  const prefsBodyLimit = bodyLimit({ maxSize: 4 * 1024 });
  const logoBodyLimit = bodyLimit({ maxSize: 300 * 1024 });
  // The library (templates + learned vocabulary) is one JSON file of at most 512 KB. This route only.
  const libraryBodyLimit = bodyLimit({ maxSize: LIBRARY_MAX_BYTES });
  // A share link is one encrypted web page, at most 10 MB (a little slack for the encryption wrapper). This route only.
  const shareBodyLimit = bodyLimit({ maxSize: SHARE_MAX_BYTES + 1024 });
  // A patient page is one encrypted web page, at most 2 MB (a little slack for the encryption wrapper). POST and PUT only.
  const patientPageBodyLimit = bodyLimit({ maxSize: PATIENT_PAGE_MAX_BYTES + 1024 });
  // A team case body is one encrypted file of at most 1 MiB and a team photo one of at most 700 KiB (a little slack for the encryption wrapper). These two routes only.
  const teamBodyBodyLimit = bodyLimit({ maxSize: TEAM_BODY_MAX_BYTES + 1024 });
  const teamBlobBodyLimit = bodyLimit({ maxSize: TEAM_BLOB_MAX_BYTES + 1024 });
  // A device's issue reports: up to 10 reports of 16 KB of facts, plus the day's request tallies. This route only.
  const issuesBodyLimit = bodyLimit({ maxSize: ISSUES_BODY_MAX });
  // What the dentists' sorting taught the shared photo sorter: at most 25 fingerprints (a few KB). This route only.
  const sorterBodyLimit = bodyLimit({ maxSize: SORTER_BODY_MAX });
  // A share link's PDF is one encrypted file of at most 15 MB (a little slack for the encryption wrapper); a viewer's question is a locked text of a few KB.
  const sharePdfBodyLimit = bodyLimit({ maxSize: SHARE_PDF_MAX_BYTES + 1024 });
  const shareAskBodyLimit = bodyLimit({ maxSize: SHARE_ASK_BOX_MAX + 512 });
  const previewBodyLimit = bodyLimit({ maxSize: CHAT_PREVIEW_IMAGE_B64_MAX + 4 * 1024 });
  // The visit and beacon of a shared page are a few bytes of JSON.
  const shareVisitBodyLimit = bodyLimit({ maxSize: 1024 });
  // A portfolio case is its JSON plus up to 4 pictures of at most 350 KB (a little slack for the form).
  const portfolioCaseBodyLimit = bodyLimit({ maxSize: 4 * 360 * 1024 + 64 * 1024 });
  app.use('*', (c, next) => {
    if (c.req.method === 'POST' && SHARE_VISIT_PATH_RE.test(c.req.path)) return shareVisitBodyLimit(c, next);
    if (c.req.path === '/v1/issues' && c.req.method === 'POST') return issuesBodyLimit(c, next);
    if (c.req.path === '/v1/sorter/examples' && c.req.method === 'POST') return sorterBodyLimit(c, next);
    if (c.req.path === '/v1/me/prefs' && c.req.method === 'PUT') return prefsBodyLimit(c, next);
    if (c.req.path === '/v1/me/logo' && c.req.method === 'PUT') return logoBodyLimit(c, next);
    if (c.req.path === '/v1/me/library' && c.req.method === 'PUT') return libraryBodyLimit(c, next);
    if (c.req.path === '/v1/support/messages' && c.req.method === 'POST' && (c.req.header('content-type') ?? '').toLowerCase().startsWith('multipart/form-data')) {
      return supportImageBodyLimit(c, next);
    }
    if (c.req.path === '/v1/portfolio/cases' && c.req.method === 'POST') return portfolioCaseBodyLimit(c, next);
    if (c.req.path === '/v1/share' && c.req.method === 'POST') return shareBodyLimit(c, next);
    if (c.req.method === 'PUT' && SHARE_UPDATE_PATH_RE.test(c.req.path)) return shareBodyLimit(c, next);
    if (c.req.method === 'PUT' && SHARE_PDF_PATH_RE.test(c.req.path)) return sharePdfBodyLimit(c, next);
    if (c.req.method === 'PUT' && PREVIEW_PATH_RE.test(c.req.path)) return previewBodyLimit(c, next);
    if (c.req.method === 'POST' && SHARE_ASK_PATH_RE.test(c.req.path)) return shareAskBodyLimit(c, next);
    if ((c.req.path === '/v1/patient-pages' && c.req.method === 'POST') || (c.req.method === 'PUT' && PATIENT_PAGE_PATH_RE.test(c.req.path))) return patientPageBodyLimit(c, next);
    if (c.req.method === 'PUT' && TEAM_BODY_PATH_RE.test(c.req.path)) return teamBodyBodyLimit(c, next);
    if (c.req.method === 'POST' && TEAM_BLOB_PATH_RE.test(c.req.path)) return teamBlobBodyLimit(c, next);
    if (c.req.path === '/v1/sync') return syncBodyLimit(c, next);
    if (c.req.path === '/v1/payment-requests' && c.req.method === 'POST') return paymentBodyLimit(c, next);
    if (c.req.path === '/v1/admin/settings/payments/qr' && c.req.method === 'POST') return qrBodyLimit(c, next);
    if (c.req.path === '/v1/admin/settings/legal' && c.req.method === 'PUT') return legalBodyLimit(c, next);
    if ((c.req.path === '/v1/admin/content/draft' && c.req.method === 'PUT') || (c.req.path === '/v1/admin/content/import' && c.req.method === 'POST')) {
      return contentBodyLimit(c, next);
    }
    return defaultBodyLimit(c, next);
  });

  function operationForPath(path: string): string | undefined {
    if (path.startsWith('/v1/sync')) return 'sync';
    if (path.startsWith('/v1/issues')) return 'issues';
    if (path.startsWith('/v1/drive')) return 'drive';
    if (path.startsWith('/v1/charges')) return 'charges';
    return undefined;
  }

  function redactedErrorMessage(message: string): string {
    return message.length > 120 ? `${message.slice(0, 120)}…` : message;
  }

  app.use('*', async (c, next) => {
    const start = deps.now();
    const sessionId = c.req.header('X-Session-Id') ?? undefined;
    const clientTraceId = c.req.header('X-Client-Trace-Id') ?? undefined;
    const traceId = crypto.randomUUID();
    setTraceContext(c, { traceId, sessionId, clientTraceId });
    try {
      await next();
    } finally {
      const ms = deps.now() - start;
      const path = routePattern(c.req.path);
      const auth = getAuth(c);
      const log: Record<string, unknown> = {
        message: `${c.req.method} ${path}`,
        method: c.req.method,
        path,
        status: c.res?.status ?? 500,
        ms,
        traceId,
        sessionId,
        clientTraceId,
      };
      if (auth.userId) log.userId = auth.userId;
      if (auth.userName) log.userName = auth.userName;
      const operation = operationForPath(c.req.path);
      if (operation) log.operation = operation;
      const errorCode = c.get('errorCode');
      const errorName = c.get('errorName');
      const errorMessage = c.get('errorMessage');
      if (errorCode) log.errorCode = errorCode;
      if (errorName) log.errorName = errorName;
      if (errorMessage) log.errorMessage = errorMessage;
      const reportsCount = c.get('reportsCount');
      const accepted = c.get('accepted');
      const dropped = c.get('dropped');
      const failureReason = c.get('failureReason');
      if (reportsCount !== undefined) log.reportsCount = reportsCount;
      if (accepted !== undefined) log.accepted = accepted;
      if (dropped !== undefined) log.dropped = dropped;
      if (failureReason) log.failureReason = failureReason;
      console.log(JSON.stringify(log));
    }
  });

  // Phone notifications for account events (payments, rewards, support replies ...): a writer puts the rows its batch read into the request's outbox and they are
  // sent after the answer. Registered BEFORE the routes so every request has an outbox (see services/pushOutbox.ts).
  app.use('*', pushOutboxMiddleware(createPushDispatcher(deps)));

  // Live line: a writer says "this part of this account changed" and the Durable Object of the account tells the other open devices once the answer is sent. No database call.
  app.use('*', nudgeOutboxMiddleware(createNudgeDispatcher(deps)));

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      c.set('errorCode', err.code);
      c.set('errorName', err.constructor.name);
      c.set('errorMessage', redactedErrorMessage(err.message));
      return sendError(c, err.status, err.code, err.message, err.fields, err.extra);
    }
    if (err instanceof HTTPException && err.status === 413) {
      c.set('errorCode', 'payload_too_large');
      c.set('errorName', err.constructor.name);
      c.set('errorMessage', 'The request body is too large.');
      return sendError(c, 413, 'payload_too_large', 'The request body is too large.');
    }
    console.error(err);
    c.set('errorCode', 'internal_error');
    c.set('errorName', err.constructor.name);
    c.set('errorMessage', 'Something went wrong.');
    return sendError(c, 500, 'internal_error', 'Something went wrong.');
  });

  app.get('/health', (c) => c.json({ ok: true }));

  app.route('/v1/auth', createAuthRoutes(deps));
  // Billing routes first: /v1/plans is public and must not hit the blanket auth middleware of the routes below.
  app.route('/v1', createPublicRoutes(deps));
  app.route('/v1', createBillingRoutes(deps));
  app.route('/v1', createAdminRoutes(deps));
  app.route('/v1', createSupportRoutes(deps));
  // Before the Me routes: they put a login check on everything below them, and this route wants its own no-store header on every answer.
  app.route('/v1', createDriveRoutes(deps));
  // Same reason: its own login check and no-store header on every answer, scoped to /share only.
  app.route('/v1', createShareRoutes(deps));
  // Same reason, scoped to /issues only (a device's reports about its own troubles).
  app.route('/v1', createIssueRoutes(deps));
  // Same reason, scoped to /sorter only (what the dentists' sorting taught the shared photo sorter: fingerprints, never a photo or any text; and the shared model).
  app.route('/v1', createSorterRoutes(deps));
  // Same reason, scoped to /portfolio only (the dentist's public portfolio).
  app.route('/v1', createPortfolioRoutes(deps));
  // Same reason, scoped to /patient-pages only.
  app.route('/v1', createPatientPageRoutes(deps));
  // Same reason, scoped to /patient-answers only (what the patients told the clinic, locked: the dentist's devices open it).
  app.route('/v1', createPatientAnswerRoutes(deps));
  // Same reason, scoped to /team-cases and /team-invites only (a case shared end-to-end encrypted with colleagues).
  app.route('/v1', createTeamCaseRoutes(deps));
  // The "link for another app": the lead's make / read / stop and the link's own calls, all signed in (a link opens only for the account that made it).
  app.route('/v1', createTeamLinkRoutes(deps));
  // Same reason, scoped to /dentists only (the colleague search of the Specialist field).
  app.route('/v1', createDentistRoutes(deps));
  // Same reason, scoped to /push/key and /me/push only (phone notifications for team cases).
  app.route('/v1', createPushRoutes(deps));
  // Same reason: the live line's ticket (own login check) and its WebSocket address (no login header possible).
  app.route('/v1', createLiveRoutes(deps));
  app.route('/v1', createMeRoutes(deps));
  app.route('/v1', createSyncRoutes(deps));
  app.route('/v1', createAnnouncementRoutes(deps));
  app.route('/v1', createChargesRoutes(deps));
  app.route('/v1', createContentRoutes(deps));

  return app;
}
