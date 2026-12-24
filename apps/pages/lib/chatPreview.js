/* global URL, console, AbortController, setTimeout, clearTimeout, Request, Headers, Response */
// CHAT LINK PREVIEWS for the Pages front door (CLAUDE.md rule 7, the eighth stated exception; the paragraph for the Privacy page is docs/privacy-chat-preview-paragraph.md).
//
// A chat app (WhatsApp, Telegram, iMessage, Facebook, X, LinkedIn, Slack, Discord ...) that is handed a link fetches the address WITHOUT running any script and builds its card from the
// <head> tags of what comes back. Our pages are one app (index.html), so without this every link would preview the landing page. For the three link kinds below, a visitor that is NOT a person
// in a browser gets the same index.html with the head tags rewritten from the small READABLE record the dentist's device sent with the link (the API answers it on /v1/public/.../preview):
//   /s/<id>, /dr/<handle>/<name>  a shared case link        /p/<id>  a patient page        /dr/<handle>  a public portfolio page
// Everything else (/e/..., /j/..., the app itself) is never touched here: the private links of the app keep their generic tags and the files are served exactly as before.
//
// What this must never do (each point has a test in scripts/chatPreview.test.mjs):
//   - change what the app does: the page's body, scripts and the version/boot-guard meta are untouched; only <title>, the description and the og:/twitter: tags (and `robots`) are replaced;
//   - make a real person wait or see anything different: a browser navigation (Sec-Fetch-Dest: document) goes straight to the static page;
//   - count as an open: it only READS the preview record (the API route changes nothing) and the bot never runs the page, so the encrypted page is never fetched;
//   - fail: no record, a dead link, a slow API (5 seconds or more), a broken answer: the page is served as it was, status 200;
//   - put anything unescaped into the HTML.

/** The address a card's picture and link are named by (one address for everything). */
export const PUBLIC_ORIGIN = 'https://casecapture.pro';
/**
 * The API answer is waited for this long; after that the plain page is served. Only link-preview programs ever wait (a person's browser skips all of this). It was 250 ms, but after a few quiet
 * minutes the API needs 1 to 3 s to wake up, so the first paste of a link in WhatsApp lost its card (issue #60).
 */
export const API_TIMEOUT_MS = 5000;

/** The specialties that have a ready-made card in /og/ (kept equal to the shared package's CHAT_PREVIEW_CARDS and the web app's specialty names by scripts/chatPreview.test.mjs). */
export const CARDS = ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'oralmed', 'tmd', 'sleep', 'general'];
/** The English names of those specialties, for a portfolio page's title. */
export const SPECIALTY_EN = {
  ortho: 'Orthodontics',
  aligner: 'Clear Aligners',
  endo: 'Endodontics',
  perio: 'Periodontics',
  prostho: 'Prosthodontics',
  fullrehab: 'Full-mouth Rehabilitation',
  implant: 'Implantology',
  surgery: 'Oral Surgery',
  pedo: 'Pedodontics',
  cosmetic: 'Cosmetic / Smile',
  resto: 'Restorative',
  oralmed: 'Oral Medicine',
  tmd: 'TMD / Occlusion',
  sleep: 'Sleep Dentistry',
  general: 'General / Other',
};

const ID_RE = /^[A-Za-z0-9_-]{16}$/;
const HANDLE_RE = /^[A-Za-z0-9_-]{1,60}$/;
const CAPS = { title: 80, description: 160, ribbon: 60 };

/** The programs that fetch a link to build a card. A match is enough; a request with no `Sec-Fetch-Dest` at all is treated as one too (see `isPreviewRequest`). */
const BOT_RE = /whatsapp|facebookexternalhit|facebot|meta-externalagent|twitterbot|telegrambot|slackbot|slack-imgproxy|linkedinbot|discordbot|skypeuripreview|viber|line-poker|signal|applebot|imessage|linkpresentation|googlebot|google-inspectiontool|bingbot|bingpreview|pinterest|redditbot|embedly|iframely|mastodon|tumblr|vkshare|bitlybot|quora|nuzzel|outbrain|w3c_validator|snapchat|yahoo|duckduckbot|yandex|baiduspider|preview|crawler|spider|bot\b/i;

/**
 * Is this request a link-preview program rather than a person in a browser? Every modern browser says what it is fetching (`Sec-Fetch-Dest: document` for a page the person navigated to); a chat
 * app's fetcher does not, and most also name themselves. Either is enough. Only GET.
 */
export function isPreviewRequest(request) {
  if (request.method !== 'GET') return false;
  const dest = request.headers.get('sec-fetch-dest');
  if (dest === 'document' || dest === 'iframe') return BOT_RE.test(request.headers.get('user-agent') || '');
  return true;
}

/** HTML-escape a value for an attribute or for text. */
export function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const UNWANTED = new RegExp('[' + [[0, 31], [127, 159], [0x2028, 0x2029], [0x202a, 0x202e]].map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'g');

/** A short text from the API, safe to use: a string, control characters taken out, cut to `max` characters. Anything else is ''. */
function clean(value, max) {
  if (typeof value !== 'string') return '';
  // (control characters, line separators and bidi overrides become spaces; the pattern is built from numbers so that no invisible character sits in this file)
  return Array.from(value.replace(UNWANTED, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}

/**
 * What to show for a shared case link or a patient page: the API's record, checked again here (shape, caps, the language, a card that exists). Null = show the plain page.
 */
export function cardFromRecord(kind, record, origin = PUBLIC_ORIGIN) {
  if (!record || typeof record !== 'object') return null;
  const title = clean(record.title, CAPS.title);
  const description = clean(record.description, CAPS.description);
  if (!title || !description) return null;
  const lang = record.lang === 'ar' ? 'ar' : 'en';
  const card = CARDS.includes(record.card) ? record.card : 'general';
  const ribbon = clean(record.ribbon, CAPS.ribbon);
  let image;
  if (record.hasImage === true && typeof record.id === 'string' && ID_RE.test(record.id)) {
    image = `${origin}/v1/public/${kind === 'share' ? 'share' : 'patient-page'}/${record.id}/preview.jpg`;
  } else {
    image = `${origin}/og/${kind === 'patient' ? 'patient' : card}-${lang}.jpg`;
  }
  return { title, description, lang, image, alt: ribbon || title, custom: image.includes('/v1/public/') };
}

/** What to show for a public portfolio page: only what the page itself shows to anyone. Null = show the plain page. */
export function cardFromPortfolio(record, origin = PUBLIC_ORIGIN) {
  if (!record || typeof record !== 'object') return null;
  const name = clean(record.name, 60);
  if (!name) return null;
  const specialty = typeof record.specialty === 'string' && Object.hasOwn(SPECIALTY_EN, record.specialty) ? SPECIALTY_EN[record.specialty] : '';
  const city = clean(record.city, 40);
  const clinic = clean(record.clinic, 60);
  const rating = record.rating && typeof record.rating === 'object' && Number.isFinite(record.rating.average) && Number.isFinite(record.rating.count) ? record.rating : null;
  const title = clean([name, specialty].filter(Boolean).join(' · '), CAPS.title);
  const where = [clinic, city].filter(Boolean).join(', ');
  const stars = rating ? `★ ${(Math.round(rating.average * 10) / 10).toFixed(1)} from ${Math.max(0, Math.floor(rating.count))} patients. ` : '';
  const description = clean(`${stars}${where ? `${where}. ` : ''}Finished cases, before and after, on CaseCapture.`, CAPS.description);
  const card = typeof record.specialty === 'string' && CARDS.includes(record.specialty) ? record.specialty : 'general';
  return { title, description, lang: 'en', image: `${origin}/og/${card}-en.jpg`, alt: title, custom: false };
}

/** The head tags for a card, every value escaped. `url` has no query and no fragment. */
export function headTags(card, url) {
  const t = esc(card.title);
  const d = esc(card.description);
  const i = esc(card.image);
  const a = esc(card.alt);
  return [
    `<title>${t}</title>`,
    `<meta name="description" content="${d}" />`,
    // a private link is never listed by a search engine
    `<meta name="robots" content="noindex, nofollow" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="CaseCapture" />`,
    `<meta property="og:locale" content="${card.lang === 'ar' ? 'ar_AR' : 'en_US'}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:image" content="${i}" />`,
    `<meta property="og:image:secure_url" content="${i}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${a}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${i}" />`,
    `<meta name="twitter:image:alt" content="${a}" />`,
  ].join('\n    ');
}

/**
 * The page's HTML with the generic title, description and og:/twitter: tags replaced by `tags`. Only the <head> is looked at; the body and every script stay exactly as they were. Returns the
 * HTML unchanged when it has no <head> (never a broken page).
 */
export function rewriteHead(html, tags) {
  const end = html.indexOf('</head>');
  if (end < 0) return html;
  let head = html.slice(0, end);
  const rest = html.slice(end);
  head = head
    .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="robots"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, '');
  // after the viewport line, so the charset and viewport stay at the very top and the tags are read early
  const viewport = /<meta\s+name="viewport"[^>]*>/i.exec(head);
  if (viewport) {
    const at = viewport.index + viewport[0].length;
    return `${head.slice(0, at)}\n    ${tags}${head.slice(at)}${rest}`;
  }
  return `${head}    ${tags}\n  ${rest}`;
}

/** The address of the page without the query and without any fragment (a fragment never reaches us; this keeps a stray one out of og:url for good). */
export function pageUrl(request, origin = PUBLIC_ORIGIN) {
  const u = new URL(request.url);
  return `${origin}${u.pathname.replace(/\/+$/, '') || '/'}`;
}

async function fetchJson(env, path, request, kind = 'unknown') {
  const controller = new AbortController();
  let timer;
  // the answer is raced against the clock too, so a binding that ignores the abort cannot hold the page back
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      // only the kind of link: its address is never written to a log
      console.warn(`chat preview: no answer in ${API_TIMEOUT_MS} ms (${kind}), plain page served`);
      resolve(null);
    }, API_TIMEOUT_MS);
  });
  const ask = (async () => {
    const url = new URL(path, request.url);
    const ip = request.headers.get('cf-connecting-ip');
    const res = await env.API.fetch(new Request(url, { method: 'GET', headers: { accept: 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) }, signal: controller.signal }));
    if (!res.ok) {
      console.warn(`chat preview: API answered ${res.status} (${kind})`);
      return null;
    }
    try {
      return await res.json();
    } catch (err) {
      console.warn(`chat preview: bad JSON (${kind}): ${err?.name || 'Error'}`);
      return null;
    }
  })().catch((err) => {
    if (err?.name !== 'AbortError') {
      console.warn(`chat preview: request failed (${kind}): ${err?.name || 'Error'} ${err?.message || ''}`.trim());
    }
    return null;
  });
  try {
    return await Promise.race([ask, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The handler behind /s/<id>, /p/<id>, /dr/<handle>/<name> and /dr/<handle>. `spec`: `{ kind: 'share' | 'patient' | 'portfolio', path }` where `path` is the API route to ask (already built from validated
 * parts, or null when the address is not a valid one). A person in a browser, a bad address, no record, a slow API: the static page, untouched.
 */
export async function servePreview(context, spec, origin = PUBLIC_ORIGIN) {
  const { request, env, next } = context;
  if (!spec.path || !isPreviewRequest(request) || !env || !env.API) return next();
  const [asset, record] = await Promise.all([next(), fetchJson(env, spec.path, request, spec.kind)]);
  const type = asset.headers.get('content-type') || '';
  if (!asset.ok || !/text\/html/i.test(type) || !record) return asset;
  const card = spec.kind === 'portfolio' ? cardFromPortfolio(record, origin) : cardFromRecord(spec.kind, record, origin);
  if (!card) return asset;
  const html = rewriteHead(await asset.text(), headTags(card, pageUrl(request, origin)));
  const headers = new Headers(asset.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('etag');
  headers.set('content-type', 'text/html; charset=utf-8');
  // one answer per link and per kind of visitor, never kept by a shared cache; a card that changed (an update, a stopped link) must show at the next fetch
  headers.set('cache-control', 'no-store');
  headers.set('vary', 'User-Agent, Sec-Fetch-Dest');
  headers.set('x-robots-tag', 'noindex');
  return new Response(html, { status: 200, headers });
}

/** The API paths, built only from addresses that passed their pattern (null otherwise). */
export const routes = {
  share: (id) => (ID_RE.test(id) ? `/v1/public/share/${id}/preview` : null),
  patient: (id) => (ID_RE.test(id) ? `/v1/public/patient-page/${id}/preview` : null),
  shareByName: (handle, slug) => (HANDLE_RE.test(handle) && HANDLE_RE.test(slug) ? `/v1/public/share/by/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}/preview` : null),
  portfolio: (handle) => (HANDLE_RE.test(handle) ? `/v1/public/portfolio/${encodeURIComponent(handle)}/preview` : null),
};
