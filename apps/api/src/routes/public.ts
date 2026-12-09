import { Hono, type Context } from 'hono';
import { PAGE_REV_HEADER, PATIENT_PAGE_ID_RE, PORTFOLIO_HANDLE_RE, portfolioReportBodySchema, SHARE_ID_HEADER, SHARE_ID_RE, SHARE_PDF_HEADER, SHARE_PW_HEADER, SHARE_SLUG_RE, shareAskBodySchema, type PublicPageMetaResponse, type ShareAskKeyResponse, TEAM_CASE_ID_RE, TEAM_ERROR, type PublicTeamInviteResponse, shareBeaconBodySchema, shareVisitBodySchema, type LegalDocResponse, type ShareVisitResponse } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { UUID_RE } from '../lib/cursor.js';
import { ApiError, sendError } from '../lib/errors.js';
import { clientIp, createRateLimiter, rateLimitMiddleware } from '../lib/rateLimit.js';
import { verifyUnsubscribeToken } from '../lib/unsubscribe.js';
import { unsubscribeUser } from '../services/marketingEmail.js';
import { getLegalSettings, getPublicConfig } from '../services/consoleSettings.js';
import { getPublicQr } from '../services/qr.js';
import { readerAvailable } from '../services/receiptReads.js';
import { openPatientPage, peekPatientPageRev } from '../services/patientPages.js';
import { previewTeamInvite } from '../services/teamCases.js';
import { getPublicPreview, getPublicSharePreviewBySlug, openPreviewImage } from '../services/chatPreview.js';
import { OpenThrottle, openShare, openShareBySlug, peekShareRevById, peekShareRevBySlug, type OpenedShare } from '../services/share.js';
import { askKeyOf, createShareAsk, openSharePdf } from '../services/shareRevenue.js';
import { getPortfolioPreview, openPublicPicture, openPublicPortfolio, reportPortfolio } from '../services/portfolio.js';
import { placeOf, recordBeacon, recordVisit } from '../services/shareVisits.js';
import { parseJsonBody } from '../lib/validate.js';
import { createPublicPatientRoutes } from './publicPatient.js';

/**
 * Things anyone can read without a login. Mounted BEFORE the routes that require a login, on purpose:
 * the app needs the registration switch, support details and legal texts before the dentist has an account.
 */
export function createPublicRoutes(deps: AppDeps): Hono {
  const app = new Hono();
  const { db } = deps;

  // The patient page's answers and phone notifications (own error handler: a phone's address must never reach a log).
  app.route('/', createPublicPatientRoutes(deps));

  app.get('/app-config', async (c) => {
    c.header('Cache-Control', 'public, max-age=30');
    return c.json(await getPublicConfig(db, { driveClientId: deps.config.GOOGLE_CLIENT_ID?.trim() || null, readerAvailable: (choice) => readerAvailable(deps, choice) }));
  });

  app.get('/legal/:doc', async (c) => {
    const doc = c.req.param('doc');
    if (doc !== 'terms' && doc !== 'privacy') return sendError(c, 404, 'not_found', 'Document not found.');
    const legal = await getLegalSettings(db);
    const body: LegalDocResponse = doc === 'terms' ? { en: legal.termsEn, ar: legal.termsAr, version: legal.version } : { en: legal.privacyEn, ar: legal.privacyAr, version: legal.version };
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(body);
  });

  // ---- Unsubscribe from marketing email. No login: the token in the link is the proof (see lib/unsubscribe.ts).
  // Generous on purpose: mail providers send the one-click requests for many of their users from the same few addresses.
  const unsubscribeLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const unsubscribeLimit = rateLimitMiddleware(unsubscribeLimiter, deps.now, (c) => clientIp(c));
  const tokenOf = (c: Context): string => c.req.query('token') ?? '';

  // GET changes nothing (link checkers and mail scanners open links): a person's browser is sent to the web page, which confirms with a POST;
  // anything else gets a small JSON answer saying whether the link is good.
  app.get('/public/unsubscribe', unsubscribeLimit, async (c) => {
    const token = tokenOf(c);
    if ((c.req.header('accept') ?? '').includes('text/html')) return c.redirect(`${deps.config.APP_URL.replace(/\/+$/, '')}/unsubscribe?token=${encodeURIComponent(token)}`, 302);
    if ((await verifyUnsubscribeToken(deps.config, token)) === null) return sendError(c, 400, 'invalid_token', 'This unsubscribe link is not valid.');
    return c.json({ valid: true, action: 'unsubscribe' });
  });

  // The one-click button of mail apps (RFC 8058: POST with `List-Unsubscribe=One-Click`) and the web page both land here.
  app.post('/public/unsubscribe', unsubscribeLimit, async (c) => {
    const userId = await verifyUnsubscribeToken(deps.config, tokenOf(c));
    if (userId === null) return sendError(c, 400, 'invalid_token', 'This unsubscribe link is not valid.');
    await unsubscribeUser(db, userId, deps.now());
    return c.json({ ok: true });
  });

  // Only the InstaPay QR image is public. Receipts (and every other file) answer 404 here.
  app.get('/public/files/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return sendError(c, 404, 'not_found', 'File not found.');
    const file = await getPublicQr(deps, id);
    if (!file) return sendError(c, 404, 'not_found', 'File not found.');
    return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(file.bytes.byteLength),
        // A new upload gets a new id, so a cached copy can never be stale.
        'Cache-Control': 'public, max-age=86400, immutable',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // ---- A shared case: anyone with the link fetches the ENCRYPTED page (the key is in the link's #fragment and never reaches us) and opens it in
  // their browser. One answer for unknown, expired and revoked links, so nobody can tell them apart. Never cached by anyone.
  const shareLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const shareOpenThrottle = new OpenThrottle();
  // What the page needs to know before it opens travels in three small headers (nothing about the case): the link's id (the readable address names it differently), the password-locked key when the link
  // asks for a password (the page then opens WITHOUT the key part of the address), and whether a PDF can be downloaded.
  const sendShare = (found: OpenedShare) =>
    new Response(found.bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(found.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        [SHARE_ID_HEADER]: found.id,
        [PAGE_REV_HEADER]: String(found.rev),
        ...(found.pwBox ? { [SHARE_PW_HEADER]: found.pwBox } : {}),
        ...(found.hasPdf ? { [SHARE_PDF_HEADER]: '1' } : {}),
      },
    });
  app.get('/public/share/:id', rateLimitMiddleware(shareLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const gone = () => sendError(c, 404, 'share_gone', 'This link is no longer available.');
    if (!SHARE_ID_RE.test(id)) return gone();
    const count = shareOpenThrottle.shouldCount(id, clientIp(c), deps.now());
    const found = await openShare({ db, storage: deps.storage }, id, deps.now(), { count });
    return found ? sendShare(found) : gone();
  });

  // The readable address of a Pro link, `/dr/<handle>/<name>`: the same encrypted page (and the same headers), found by the dentist's portfolio address and the link's name. One answer for every miss.
  app.get('/public/share/by/:handle/:slug', rateLimitMiddleware(shareLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const handle = c.req.param('handle');
    const slug = c.req.param('slug');
    const gone = () => sendError(c, 404, 'share_gone', 'This link is no longer available.');
    if (!PORTFOLIO_HANDLE_RE.test(handle) || !SHARE_SLUG_RE.test(slug)) return gone();
    const count = shareOpenThrottle.shouldCount(`${handle}/${slug}`, clientIp(c), deps.now());
    const found = await openShareBySlug({ db, storage: deps.storage }, handle, slug, deps.now(), { count });
    return found ? sendShare(found) : gone();
  });

  // The link's PDF (encrypted with the page's key; only a browser that has the key opens it). Never cached.
  const sharePdfLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 30 });
  app.get('/public/share/:id/pdf', rateLimitMiddleware(sharePdfLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const gone = () => sendError(c, 404, 'share_gone', 'This link is no longer available.');
    if (!SHARE_ID_RE.test(id)) return gone();
    const bytes = await openSharePdf({ db, storage: deps.storage }, id, deps.now());
    if (!bytes) return gone();
    return new Response(bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' },
    });
  });

  // ---- A patient page: the same idea as a shared case (an ENCRYPTED page, the key stays in the link's #fragment) but a living link the dentist's device keeps
  // updating. One answer for unknown, expired and stopped pages. Opening it never extends its life (only the dentist's update does). Never cached by anyone.
  const patientPageLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  const patientPageOpenThrottle = new OpenThrottle();
  app.get('/public/patient-page/:id', rateLimitMiddleware(patientPageLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const gone = () => sendError(c, 404, 'page_gone', 'This page is no longer available.');
    if (!PATIENT_PAGE_ID_RE.test(id)) return gone();
    const count = patientPageOpenThrottle.shouldCount(id, clientIp(c), deps.now());
    const found = await openPatientPage({ db, storage: deps.storage }, id, deps.now(), { count });
    if (!found) return gone();
    return new Response(found.bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(found.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        [PAGE_REV_HEADER]: String(found.rev),
      },
    });
  });

  // ---- CHAT LINK PREVIEWS (CLAUDE.md rule 7, the eighth stated exception). What a chat app may show for a link: the readable record the dentist's device sent (title, line of words, ribbon, language, card) and the card picture. The Pages
  // function (apps/pages/functions) asks here when a link-preview bot fetches /s/<id>, /p/<id> or /dr/<handle>/<name>, and writes the answer into the page's <head>. Reading changes NOTHING: no open is counted, no clock starts, nothing is
  // renewed. One 404 for no record, an unknown, a stopped and an ended link. The answers carry no secret (the id is already in the link), so a short public cache is fine; the high limit is because the Pages function asks for every bot.
  const previewLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 1200 });
  const previewLimit = rateLimitMiddleware(previewLimiter, deps.now, (c) => clientIp(c));
  const sendPreview = (c: Context, found: Awaited<ReturnType<typeof getPublicPreview>>, goneCode: string) => {
    c.header('X-Robots-Tag', 'noindex');
    if (!found) {
      c.header('Cache-Control', 'no-store');
      return sendError(c, 404, goneCode, 'This link is no longer available.');
    }
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(found);
  };
  app.get('/public/share/by/:handle/:slug/preview', previewLimit, async (c) => {
    const handle = c.req.param('handle');
    const slug = c.req.param('slug');
    const found = PORTFOLIO_HANDLE_RE.test(handle) && SHARE_SLUG_RE.test(slug) ? await getPublicSharePreviewBySlug({ db, storage: deps.storage }, handle, slug, deps.now()) : null;
    return sendPreview(c, found, 'share_gone');
  });
  app.get('/public/share/:id/preview', previewLimit, async (c) => {
    const id = c.req.param('id');
    return sendPreview(c, SHARE_ID_RE.test(id) ? await getPublicPreview({ db, storage: deps.storage }, 'share', id, deps.now()) : null, 'share_gone');
  });
  app.get('/public/patient-page/:id/preview', previewLimit, async (c) => {
    const id = c.req.param('id');
    return sendPreview(c, PATIENT_PAGE_ID_RE.test(id) ? await getPublicPreview({ db, storage: deps.storage }, 'patient', id, deps.now()) : null, 'page_gone');
  });
  // The card picture. The record may say there is one while the store has lost it: then the ready-made card of the specialty answers (a redirect), never a broken picture.
  const sendPreviewImage = async (c: Context, kind: 'share' | 'patient', id: string, valid: boolean) => {
    c.header('X-Robots-Tag', 'noindex');
    const found = valid ? await openPreviewImage({ db, storage: deps.storage }, kind, id, deps.now()) : null;
    if (!found) {
      c.header('Cache-Control', 'no-store');
      return sendError(c, 404, kind === 'share' ? 'share_gone' : 'page_gone', 'This link is no longer available.');
    }
    if ('fallback' in found) {
      c.header('Cache-Control', 'public, max-age=300');
      return c.redirect(`/og/${found.fallback.card}-${found.fallback.lang}.jpg`, 302);
    }
    return new Response(found.bytes.slice().buffer as ArrayBuffer, {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(found.bytes.byteLength), 'Cache-Control': 'public, max-age=300', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' },
    });
  };
  app.get('/public/share/:id/preview.jpg', previewLimit, (c) => sendPreviewImage(c, 'share', c.req.param('id'), SHARE_ID_RE.test(c.req.param('id'))));
  app.get('/public/patient-page/:id/preview.jpg', previewLimit, (c) => sendPreviewImage(c, 'patient', c.req.param('id'), PATIENT_PAGE_ID_RE.test(c.req.param('id'))));

  // ---- "Is there a newer copy?" for a page that is open on someone's screen: only the version number, one plain read, no open counted. The open page asks every half minute while it is on screen, so
  // the allowance is generous (a few tabs of one clinic's network). One answer for unknown and dead pages. Never cached by anyone.
  const metaLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 240 });
  const metaLimit = rateLimitMiddleware(metaLimiter, deps.now, (c) => clientIp(c));
  const sendMeta = (c: Context, rev: number | null, goneCode: string, goneText: string) => {
    c.header('Cache-Control', 'no-store');
    if (rev === null) return sendError(c, 404, goneCode, goneText);
    return c.json({ rev } satisfies PublicPageMetaResponse);
  };
  app.get('/public/patient-page/:id/meta', metaLimit, async (c) => {
    const id = c.req.param('id');
    const rev = PATIENT_PAGE_ID_RE.test(id) ? await peekPatientPageRev({ db, storage: deps.storage }, id, deps.now()) : null;
    return sendMeta(c, rev, 'page_gone', 'This page is no longer available.');
  });
  app.get('/public/share/:id/meta', metaLimit, async (c) => {
    const id = c.req.param('id');
    const rev = SHARE_ID_RE.test(id) ? await peekShareRevById({ db, storage: deps.storage }, id, deps.now()) : null;
    return sendMeta(c, rev, 'share_gone', 'This link is no longer available.');
  });
  app.get('/public/share/by/:handle/:slug/meta', metaLimit, async (c) => {
    const handle = c.req.param('handle');
    const slug = c.req.param('slug');
    const rev = PORTFOLIO_HANDLE_RE.test(handle) && SHARE_SLUG_RE.test(slug) ? await peekShareRevBySlug({ db, storage: deps.storage }, handle, slug, deps.now()) : null;
    return sendMeta(c, rev, 'share_gone', 'This link is no longer available.');
  });

  // ---- What an invitee sees before signing up (see services/teamCases.ts): the lead's name, the encrypted teaser (only the link's key opens it) and whether the
  // link is used up. One answer for unknown, revoked, expired and dead-case invites. Never cached by anyone.
  const teamInviteLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  app.get('/public/team-invite/:id', rateLimitMiddleware(teamInviteLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.req.param('id');
    const gone = () => sendError(c, 404, TEAM_ERROR.inviteGone, 'This invitation is no longer available.');
    if (!TEAM_CASE_ID_RE.test(id)) return gone();
    const found: PublicTeamInviteResponse | null = await previewTeamInvite(db, id, deps.now());
    return found ? c.json(found) : gone();
  });

  // ---- The anonymous visit funnel of the shared page (see services/shareVisits.ts). The page's own browser reports: opened, then (repeatedly) how long
  // it stayed, how far it scrolled and which button it tapped. Nothing identifies the person (a random id the browser made up) and the answers never echo
  // anything that was sent. An unknown, expired and revoked link all answer the same 404.
  const visitLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 120 });
  // Beacons repeat while the page is open, so they get a much higher limit.
  const beaconLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 600 });
  const noStore = (c: Context) => c.header('Cache-Control', 'no-store');

  app.post('/public/share/:id/visit', rateLimitMiddleware(visitLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    const body = await parseJsonBody(c, shareVisitBodySchema);
    if (!(await recordVisit(db, id, body.visitor, deps.now(), placeOf((c.get as (key: string) => unknown)('cf'))))) return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    return c.json({ ok: true } satisfies ShareVisitResponse);
  });

  // `navigator.sendBeacon` sends text/plain (and cannot set headers), so the body is read as text and parsed as JSON whatever the content type says.
  app.post('/public/share/:id/beacon', rateLimitMiddleware(beaconLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    let raw: unknown;
    try {
      raw = JSON.parse(await c.req.text());
    } catch {
      throw new ApiError(422, 'invalid_json', 'The request body must be valid JSON.');
    }
    const parsed = shareBeaconBodySchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.');
    await recordBeacon(db, id, parsed.data, deps.now());
    return c.body(null, 204);
  });

  // ---- A viewer's question to the dentist (Pro, see services/shareRevenue.ts). The page asks for the dentist's ACCOUNT public key, locks the question (text, WhatsApp number, consent) with it in the browser and sends the locked
  // text; we store ciphertext only and tell the dentist generically. One answer for a link that cannot take questions (dead, not Pro, no account lock).
  const askLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 8 });
  const askKeyLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 60 });
  app.get('/public/share/:id/ask-key', rateLimitMiddleware(askKeyLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    const publicKey = await askKeyOf({ db, storage: deps.storage }, id, deps.now());
    return c.json({ publicKey } satisfies ShareAskKeyResponse);
  });
  app.post('/public/share/:id/ask', rateLimitMiddleware(askLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    noStore(c);
    const id = c.req.param('id');
    if (!SHARE_ID_RE.test(id)) return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    const body = await parseJsonBody(c, shareAskBodySchema);
    const out = await createShareAsk({ db, storage: deps.storage }, id, body.box, deps.now());
    if (out === 'gone') return sendError(c, 404, 'share_gone', 'This link is no longer available.');
    if (out === 'full') return sendError(c, 429, 'share_ask_full', 'This doctor cannot take more questions now.');
    return c.json({ ok: true });
  });

  // ---- A dentist's public portfolio (see services/portfolio.ts): READABLE highlights the dentist chose, no login. One 404 for an unknown, unpublished, taken down or removed
  // address (and for every address while the owner has the feature off). A short public cache; search engines are told `noindex` unless the owner allowed them.
  const portfolioLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 240 });
  const portfolioPictureLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 1200 });
  const portfolioReportLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
  const portfolioOpenThrottle = new OpenThrottle();
  const robots = (c: Context, indexable: boolean) => {
    if (!indexable) c.header('X-Robots-Tag', 'noindex');
  };
  const portfolioGone = (c: Context) => {
    c.header('X-Robots-Tag', 'noindex');
    return sendError(c, 404, 'portfolio_gone', 'This page is not available.');
  };
  app.get('/public/portfolio/:handle', rateLimitMiddleware(portfolioLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    const handle = c.req.param('handle');
    c.header('X-Content-Type-Options', 'nosniff');
    if (!PORTFOLIO_HANDLE_RE.test(handle)) return portfolioGone(c);
    const count = portfolioOpenThrottle.shouldCount(handle, clientIp(c), deps.now());
    const found = await openPublicPortfolio({ db, storage: deps.storage }, handle, deps.now(), { count });
    if (!found) return portfolioGone(c);
    c.header('Cache-Control', 'public, max-age=30');
    robots(c, found.indexable);
    return c.json(found);
  });

  // A portfolio page's chat card: only what the page itself shows to anyone; reading counts no open.
  app.get('/public/portfolio/:handle/preview', previewLimit, async (c) => {
    const handle = c.req.param('handle');
    c.header('X-Robots-Tag', 'noindex');
    const found = PORTFOLIO_HANDLE_RE.test(handle) ? await getPortfolioPreview(db, handle) : null;
    if (!found) {
      c.header('Cache-Control', 'no-store');
      return sendError(c, 404, 'portfolio_gone', 'This page is not available.');
    }
    c.header('Cache-Control', 'public, max-age=300');
    return c.json(found);
  });

  app.get('/public/portfolio/:handle/pic/:key', rateLimitMiddleware(portfolioPictureLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    const handle = c.req.param('handle');
    const key = c.req.param('key');
    if (!PORTFOLIO_HANDLE_RE.test(handle) || !/^[a-f0-9]{48}$/.test(key)) return portfolioGone(c);
    const file = await openPublicPicture({ db, storage: deps.storage }, handle, key);
    if (!file) return portfolioGone(c);
    return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
      status: 200,
      headers: {
        'Content-Type': file.mime,
        'Content-Length': String(file.bytes.byteLength),
        'Cache-Control': 'public, max-age=300',
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
      },
    });
  });

  app.post('/public/portfolio/:handle/report', rateLimitMiddleware(portfolioReportLimiter, deps.now, (c) => clientIp(c)), async (c) => {
    c.header('Cache-Control', 'no-store');
    const handle = c.req.param('handle');
    if (!PORTFOLIO_HANDLE_RE.test(handle)) return portfolioGone(c);
    const body = await parseJsonBody(c, portfolioReportBodySchema);
    if (!(await reportPortfolio(db, handle, body.reason, body.caseId ?? null, deps.now()))) return portfolioGone(c);
    return c.body(null, 204);
  });

  return app;
}
