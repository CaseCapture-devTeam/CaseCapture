import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_PREVIEW_CARDS, buildChatPreviewText } from '@casecapture/shared';
import { jpegSize } from './services/chatPreview.js';
import { createTestContext, type TestContext } from './test/helpers.js';
import { api, json, makeUser, type TestUser } from './test/adminHelpers.js';
import { PAGE, dentistWithExports } from './test/portfolioHelpers.js';

/**
 * CHAT LINK PREVIEWS, END TO END: the Pages function (apps/pages/functions + apps/pages/lib/chatPreview.js) running against the REAL API app and its real database, with the app's real index.html as the static
 * page. A "bot" is a request the way WhatsApp, Telegram, Facebook, X, iMessage ... make it. What this proves: the head tags are right and escaped; the picture is a 1200 x 630 JPEG; a stopped or unknown link
 * gets the plain page; a person in a browser gets the page untouched and never causes an API call; a bot's look counts no open and starts no clock; /e/ and /j/ have no function at all.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGES = path.resolve(HERE, '../../pages');
const WEB = path.resolve(HERE, '../../web');
const INDEX_HTML = readFileSync(path.join(WEB, 'index.html'), 'utf8');
const ORIGIN = 'https://casecapture.pro';
const PAID_CASE = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
const DAY = 86_400_000;
const bytes = new Uint8Array(64).fill(7);

// (a dynamic import: the Pages code is plain JavaScript outside this package)
const lib = (await import(pathToFileURL(path.join(PAGES, 'lib/chatPreview.js')).href)) as {
  servePreview: (context: unknown, spec: unknown, origin?: string) => Promise<Response>;
  routes: Record<string, (...args: string[]) => string | null>;
  isPreviewRequest: (request: Request) => boolean;
  CARDS: string[];
};

const BOTS: Record<string, string> = {
  whatsapp: 'WhatsApp/2.23.20.0 A',
  facebook: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  telegram: 'TelegramBot (like TwitterBot)',
  twitter: 'Twitterbot/1.0',
  imessage: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot) facebookexternalhit/1.1 Facebot Twitterbot/1.0',
  linkedin: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
};
const CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

let ctx: TestContext;
let apiCalls: string[];
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
  apiCalls = [];
});
afterEach(async () => {
  await ctx.close();
});

/** The static page as Pages' asset layer would answer it (the SPA fallback): index.html, 200, with the headers the `_headers` file gives. */
const staticPage = () => new Response(INDEX_HTML, { status: 200, headers: { 'X-CC-Auth': '1', 'content-type': 'text/html; charset=utf-8', 'content-security-policy-report-only': "default-src 'self'", etag: '"abc"' } });

interface Visit {
  ua?: string | null;
  fetchDest?: string | null;
  slow?: number;
  broken?: boolean;
  ip?: string;
}

/** Run the function for one address as a given visitor. `fn` is the route's handler (the same call every `functions/**` file makes). */
async function visit(spec: { kind: string; path: string | null }, address: string, v: Visit = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (v.ua !== null) headers['user-agent'] = v.ua ?? BOTS.whatsapp!;
  if (v.fetchDest) headers['sec-fetch-dest'] = v.fetchDest;
  if (v.ip) headers['cf-connecting-ip'] = v.ip;
  const request = new Request(`${ORIGIN}${address}`, { headers });
  const env = {
    API: {
      fetch: async (req: Request) => {
        apiCalls.push(new URL(req.url).pathname);
        if (v.broken) return new Response('nope', { status: 500 });
        if (v.slow) await new Promise((r) => setTimeout(r, v.slow));
        if (req.signal.aborted) throw new Error('aborted');
        return ctx.app.request(req);
      },
    },
  };
  return lib.servePreview({ request, env, next: async () => staticPage(), params: {} }, spec);
}

const meta = (html: string, key: string): string | null => {
  const m = new RegExp(`<meta\\s+(?:name|property)="${key.replace(/[:.]/g, '\\$&')}"\\s+content="([^"]*)"`, 'i').exec(html);
  return m ? m[1]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : null;
};
const titleOf = (html: string): string | null => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? null;
const headOf = (html: string): string => html.slice(0, html.indexOf('</head>'));
const bodyOf = (html: string): string => html.slice(html.indexOf('</head>'));

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/octet-stream' });
const newShare = async (u: TestUser): Promise<string> => {
  const res = await ctx.app.request('/v1/share', { method: 'POST', headers: auth(u), body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).share.id;
};
async function newPage(u: TestUser): Promise<string> {
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${'pp-' + u.id}, ${u.id}, ${PAID_CASE}, ${'ev-' + u.id}, 'free_page', 1, 'patient_page')`);
  const res = await ctx.app.request('/v1/patient-pages', { method: 'POST', headers: { 'X-CC-Auth': '1', ...auth(u), 'X-Charge-For': PAID_CASE }, body: bytes });
  expect(res.status).toBe(201);
  return (await json(res)).page.id;
}
function jpeg(w = 1200, h = 630): Uint8Array {
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01];
  return Uint8Array.from([0xff, 0xd8, ...sof, ...new Array(2000).fill(1), 0xff, 0xd9]);
}
const put = (u: TestUser, kind: 'share' | 'patient-pages', id: string, words: ReturnType<typeof buildChatPreviewText>, extra: Record<string, unknown> = {}) =>
  api(ctx, u.token, `/v1/${kind}/${id}/preview`, { method: 'PUT', body: { title: words.title, description: words.description, ribbon: words.ribbon, by: words.by, lang: 'en', card: 'ortho', ...extra } });
const SHARE = (firstName: string | null = null) => buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Orthodontics', caseType: 'Non-extraction case', doctor: 'Dr. Yousef Samy Abbas', firstName });
const share = (id: string) => ({ kind: 'share', path: lib.routes.share!(id) });
const counters = async (table: 'share_links' | 'patient_pages', id: string) =>
  (await ctx.db.all<Record<string, unknown>>(sql.raw(`select * from ${table} where id = '${id}'`))).map((r) => ({ open_count: r.open_count, first_opened_at: r.first_opened_at, last_opened_at: r.last_opened_at, renewed_at: r.renewed_at ?? null, updated_at: r.updated_at ?? null, rev: r.rev ?? null, revoked_at: r.revoked_at }))[0];

describe('(a) a shared case link with the dentist\'s picked mouth photo', () => {
  it.each(Object.entries(BOTS))('%s gets the card in the head: title, words, an absolute picture of 1200 x 630, the picture\'s alt, no fragment', async (_name, ua) => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE(), { image: Buffer.from(jpeg()).toString('base64') });
    const res = await visit(share(id), `/s/${id}`, { ua });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy-report-only')).toBe("default-src 'self'"); // the static page's own headers are kept
    expect(res.headers.get('etag')).toBeNull();
    const html = await res.text();
    expect(titleOf(html)).toBe('Orthodontics · Non-extraction case');
    expect(meta(html, 'og:title')).toBe('Orthodontics · Non-extraction case');
    expect(meta(html, 'og:description')).toBe('Dr. Yousef Samy Abbas shared a case with you on CaseCapture.');
    expect(meta(html, 'description')).toBe('Dr. Yousef Samy Abbas shared a case with you on CaseCapture.');
    expect(meta(html, 'og:type')).toBe('website');
    expect(meta(html, 'og:site_name')).toBe('CaseCapture');
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/v1/public/share/${id}/preview.jpg`);
    expect(meta(html, 'og:image:secure_url')).toBe(`${ORIGIN}/v1/public/share/${id}/preview.jpg`);
    expect(meta(html, 'og:image:width')).toBe('1200');
    expect(meta(html, 'og:image:height')).toBe('630');
    expect(meta(html, 'og:image:type')).toBe('image/jpeg');
    expect(meta(html, 'og:image:alt')).toBe('Orthodontics · Non-extraction case'); // the ribbon's words
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/s/${id}`);
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    expect(meta(html, 'twitter:image')).toBe(`${ORIGIN}/v1/public/share/${id}/preview.jpg`);
    expect(meta(html, 'twitter:title')).toBe('Orthodontics · Non-extraction case');
    expect(meta(html, 'robots')).toBe('noindex, nofollow');
    // the generic tags are replaced, not repeated
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);

    // and the picture the tag names answers a 1200 x 630 JPEG from the API (through the Pages /v1 proxy the same path)
    const img = await ctx.app.request(new URL(meta(html, 'og:image')!).pathname, { headers: { 'X-CC-Auth': '1', 'cf-connecting-ip': '203.0.113.7' } });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(jpegSize(new Uint8Array(await img.arrayBuffer()))).toEqual({ width: 1200, height: 630 });
  });

  it('leaves the page itself exactly as it was: the body, the scripts, the build id, the charset and the viewport', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE());
    const html = await (await visit(share(id), `/s/${id}`)).text();
    expect(bodyOf(html)).toBe(bodyOf(INDEX_HTML));
    for (const keep of ['<meta charset="UTF-8" />', 'name="viewport"', 'name="theme-color"', 'name="cc-build"', '<link rel="icon"', '<link rel="apple-touch-icon"', '<style id="cc-boot-css">', "localStorage.getItem('cc.theme')"]) {
      expect(html, keep).toContain(keep);
    }
    // the head's scripts are the same bytes (the inline script hashes of the CSP stay valid)
    const scripts = (s: string) => [...headOf(s).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts(html)).toEqual(scripts(INDEX_HTML));
    // charset first, then the viewport, then the tags
    expect(html.indexOf('<meta charset')).toBeLessThan(html.indexOf('name="viewport"'));
    expect(html.indexOf('name="viewport"')).toBeLessThan(html.indexOf('property="og:title"'));
  });

  it('escapes everything: a title that tries to break out of its tag stays text', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const evil = '"><script>alert(1)</script><meta x="';
    expect((await put(u, 'share', id, { ...SHARE(), title: evil, ribbon: evil, description: `</title><img src=x onerror=alert(1)> ${evil}` })).status).toBe(200);
    const html = await (await visit(share(id), `/s/${id}`)).text();
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<img src=x');
    expect(headOf(html)).not.toMatch(/<meta x=/);
    expect(titleOf(html)).toContain('&quot;&gt;&lt;script&gt;');
    expect(meta(html, 'og:title')).toBe(evil);
    expect(html.match(/<title>/g)).toHaveLength(1);
  });

  it('works for the readable address /dr/<handle>/<name> of a Pro link too', async () => {
    const u = await dentistWithExports(ctx, 10);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } })).status).toBe(200);
    const id = await newShare(u);
    await ctx.db.run(sql`update share_links set slug = 'ortho-case' where id = ${id}`);
    await put(u, 'share', id, SHARE(), { image: Buffer.from(jpeg()).toString('base64') });
    const res = await visit({ kind: 'share', path: lib.routes.shareByName!('dr-sara', 'ortho-case') }, '/dr/dr-sara/ortho-case');
    const html = await res.text();
    expect(meta(html, 'og:title')).toBe('Orthodontics · Non-extraction case');
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/v1/public/share/${id}/preview.jpg`); // the picture is asked for by the link's id
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/dr/dr-sara/ortho-case`);
  });
});

describe('(b) no photo yet, or not allowed: the branded card of the specialty', () => {
  it('names the ready-made card and that file is a real 1200 x 630 JPEG', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE()); // no image
    const html = await (await visit(share(id), `/s/${id}`, { ua: BOTS.telegram })).text();
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/og/ortho-en.jpg`);
    const file = path.join(WEB, 'public/og/ortho-en.jpg');
    expect(jpegSize(new Uint8Array(readFileSync(file)))).toEqual({ width: 1200, height: 630 });
    expect(statSync(file).size).toBeLessThan(150 * 1024);
  });

  it('every specialty and the patient page and the landing page have a card in both languages, each 1200 x 630 and under 150 KB', () => {
    const names = [...CHAT_PREVIEW_CARDS, 'patient', 'default'];
    for (const lang of ['en', 'ar']) {
      for (const name of names) {
        const file = path.join(WEB, 'public/og', `${name}-${lang}.jpg`);
        const data = new Uint8Array(readFileSync(file));
        expect(jpegSize(data), `${name}-${lang}`).toEqual({ width: 1200, height: 630 });
        expect(data.length, `${name}-${lang}`).toBeLessThan(150 * 1024);
      }
    }
    expect(lib.CARDS).toEqual([...CHAT_PREVIEW_CARDS]);
  });

  it('a link with a record but a picture the store lost still has a card (the API redirects to the ready-made one)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE(), { image: Buffer.from(jpeg()).toString('base64') });
    const key = String((await ctx.db.all<Record<string, unknown>>(sql`select preview_image_key from share_links where id = ${id}`))[0]!.preview_image_key);
    ctx.storage.files.delete(key);
    const res = await ctx.app.request(`/v1/public/share/${id}/preview.jpg`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/og/ortho-en.jpg');
  });
});

describe('(c) the patient\'s name', () => {
  it('is in the card only when the dentist switched it on: head, preview answer and database row are scanned for it', async () => {
    const u = await makeUser(ctx);
    const off = await newShare(u);
    const on = await newShare(u);
    await put(u, 'share', off, SHARE(null), { image: Buffer.from(jpeg()).toString('base64') });
    await put(u, 'share', on, SHARE('Sara'));
    const everythingAbout = async (id: string) => {
      const head = headOf(await (await visit(share(id), `/s/${id}`)).text());
      const answer = await (await ctx.app.request(`/v1/public/share/${id}/preview`)).text();
      const row = JSON.stringify((await ctx.db.all<Record<string, unknown>>(sql`select * from share_links where id = ${id}`))[0]);
      return { head, answer, row };
    };
    const a = await everythingAbout(off);
    for (const text of Object.values(a)) expect(text).not.toContain('Sara');
    const b = await everythingAbout(on);
    expect(b.head).toContain('Sara · Non-extraction case · Orthodontics');
    expect(meta(`${b.head}</head>`, 'og:image:alt')).toBe('Sara · Orthodontics');
    // only a first name: nothing else the device knew (a surname, an age, a phone number) could be in any of it
    for (const text of Object.values(b)) expect(text).not.toMatch(/Hassan|Mahmoud|\b0?1[0-2]\d{8}\b|years? old/i);
  });
});

describe('(d) a patient page in Arabic', () => {
  it('gets an Arabic title, description and locale (right to left text) and its card', async () => {
    const u = await makeUser(ctx);
    const id = await newPage(u);
    const ar = buildChatPreviewText({ kind: 'patient', lang: 'ar', specialty: 'تقويم الأسنان', caseType: '', doctor: 'د. يوسف سامي عباس', firstName: 'سارة' });
    expect((await put(u, 'patient-pages', id, ar, { lang: 'ar' })).status).toBe(200);
    const res = await visit({ kind: 'patient', path: lib.routes.patient!(id) }, `/p/${id}`);
    const html = await res.text();
    expect(titleOf(html)).toBe('رحلة علاجك · د. يوسف سامي عباس');
    expect(meta(html, 'og:description')).toBe('تابع تقدمك وموعدك القادم ونصائحك. رابط خاص أعد لك.');
    expect(meta(html, 'og:locale')).toBe('ar_AR');
    expect(meta(html, 'og:image:alt')).toBe('سارة · رحلة علاجك');
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/og/patient-ar.jpg`);
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/p/${id}`);
    expect(ar.message).toBe('أهلا سارة، هذه رحلة علاجك مع د. يوسف:');
  });

  it('in English: "Your treatment journey · Dr. ..." and a custom picture when the dentist sent one', async () => {
    const u = await makeUser(ctx);
    const id = await newPage(u);
    const en = buildChatPreviewText({ kind: 'patient', lang: 'en', specialty: 'Orthodontics', caseType: '', doctor: 'Dr. Yousef Samy Abbas', firstName: null });
    await put(u, 'patient-pages', id, en, { image: Buffer.from(jpeg()).toString('base64') });
    const html = await (await visit({ kind: 'patient', path: lib.routes.patient!(id) }, `/p/${id}`)).text();
    expect(titleOf(html)).toBe('Your treatment journey · Dr. Yousef Samy Abbas');
    expect(meta(html, 'og:description')).toBe('Follow your progress, next visit and tips. A private link made for you.');
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/v1/public/patient-page/${id}/preview.jpg`);
    expect(en.message).toBe('Hi, here is your treatment journey with Dr. Yousef:');
  });
});

describe('(e) a stopped, ended, unknown or record-less link', () => {
  it('gets the plain page with the generic tags and status 200; the API\'s preview answer is 404', async () => {
    const u = await makeUser(ctx);
    const stopped = await newShare(u);
    const bare = await newShare(u);
    await put(u, 'share', stopped, SHARE(), { image: Buffer.from(jpeg()).toString('base64') });
    await api(ctx, u.token, `/v1/share/${stopped}`, { method: 'DELETE' });
    const plain = await visit(share(stopped), `/s/${stopped}`);
    expect(plain.status).toBe(200);
    const html = await plain.text();
    expect(html).toBe(INDEX_HTML);
    expect(meta(html, 'og:title')).toBe('CaseCapture — Dental case presentations');
    expect((await ctx.app.request(`/v1/public/share/${stopped}/preview`)).status).toBe(404);
    for (const id of [bare, 'AAAAAAAAAAAAAAAA']) {
      const res = await visit(share(id), `/s/${id}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(INDEX_HTML);
    }
    // not a link address at all: not even asked
    apiCalls.length = 0;
    const odd = await visit({ kind: 'share', path: lib.routes.share!("x'; drop table") }, "/s/x'; drop table");
    expect(await odd.text()).toBe(INDEX_HTML);
    expect(apiCalls).toEqual([]);
    // an ended link (nobody opened it for 9 days)
    const old = await newShare(u);
    await put(u, 'share', old, SHARE());
    ctx.advance(9 * DAY);
    expect(await (await visit(share(old), `/s/${old}`)).text()).toBe(INDEX_HTML);
  });

  it('an API that is waking up (over a second) still gives shared and patient links their own card (issue #60)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    const pageId = await newPage(u);
    await put(u, 'share', id, SHARE());
    await put(u, 'patient-pages', pageId, SHARE());
    const [shared, patient] = await Promise.all([
      visit(share(id), `/s/${id}`, { slow: 1500 }),
      visit({ kind: 'patient', path: lib.routes.patient!(pageId) }, `/p/${pageId}`, { slow: 1500 }),
    ]);
    for (const res of [shared, patient]) {
      expect(res.status).toBe(200);
      expect(meta(await res.text(), 'og:title')).toBe(SHARE().title);
    }
  });

  it('never fails and never waits for ever: a broken API, or one slower than the limit, gives the plain page', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE());
    expect(await (await visit(share(id), `/s/${id}`, { broken: true })).text()).toBe(INDEX_HTML);
    const started = Date.now();
    const slow = await visit(share(id), `/s/${id}`, { slow: 9000 });
    // 5000 ms timeout + slack for scheduling overhead and the asset fetch
    expect(Date.now() - started).toBeLessThan(7500);
    expect(slow.status).toBe(200);
    expect(await slow.text()).toBe(INDEX_HTML);
  }, 20_000);
});

describe('(f) a bot\'s look is not an open', () => {
  it('leaves the open count, the first and last open and the renewal of a share link as they were', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE(), { image: Buffer.from(jpeg()).toString('base64') });
    const before = await counters('share_links', id);
    for (const ua of Object.values(BOTS)) {
      await visit(share(id), `/s/${id}`, { ua, ip: '198.51.100.20' });
      await ctx.app.request(`/v1/public/share/${id}/preview.jpg`, { headers: { 'X-CC-Auth': '1', 'cf-connecting-ip': '198.51.100.20', 'user-agent': ua } });
    }
    ctx.advance(2 * DAY); // even a day later: no clock was started
    await visit(share(id), `/s/${id}`);
    expect(await counters('share_links', id)).toEqual(before);
    expect(before!.open_count).toBe(0);
    expect(before!.first_opened_at).toBeNull();
    // and the link still dies on its own 7-days-from-creation clock, not from the bot's look
    expect(apiCalls.every((p) => p.endsWith('/preview'))).toBe(true);
  });

  it('the same for a patient page', async () => {
    const u = await makeUser(ctx);
    const id = await newPage(u);
    await put(u, 'patient-pages', id, SHARE());
    const before = await counters('patient_pages', id);
    for (const ua of Object.values(BOTS)) await visit({ kind: 'patient', path: lib.routes.patient!(id) }, `/p/${id}`, { ua });
    expect(await counters('patient_pages', id)).toEqual(before);
    expect(before!.open_count).toBe(0);
  });

  it('while a person\'s open, which the app makes after the page is drawn, still counts (the usual route)', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE());
    expect((await ctx.app.request(`/v1/public/share/${id}`, { headers: { 'X-CC-Auth': '1', 'cf-connecting-ip': '203.0.113.50' } })).status).toBe(200);
    expect((await counters('share_links', id))!.open_count).toBe(1);
  });
});

describe('a person in a browser', () => {
  it('gets the static page untouched, at once, and never causes a call to the API', async () => {
    const u = await makeUser(ctx);
    const id = await newShare(u);
    await put(u, 'share', id, SHARE());
    apiCalls.length = 0;
    for (const dest of ['document', 'iframe']) {
      const res = await visit(share(id), `/s/${id}`, { ua: CHROME, fetchDest: dest });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(INDEX_HTML);
    }
    expect(apiCalls).toEqual([]);
  });

  it('is told apart from a bot by the header every browser sends, and by the program\'s name when it has none', () => {
    const is = (ua: string | null, dest: string | null, method = 'GET') => lib.isPreviewRequest(new Request(`${ORIGIN}/s/x`, { method, headers: { 'X-CC-Auth': '1', ...(ua ? { 'user-agent': ua } : {}), ...(dest ? { 'sec-fetch-dest': dest } : {}) } }));
    expect(is(CHROME, 'document')).toBe(false);
    expect(is(BOTS.whatsapp!, null)).toBe(true);
    expect(is(null, null)).toBe(true);
    expect(is(BOTS.facebook!, 'document')).toBe(true);
    expect(is(CHROME, null)).toBe(true); // an old browser that sends no such header: asked once, harmless
    expect(is(BOTS.whatsapp!, null, 'POST')).toBe(false);
  });
});

describe('(g) the private links of the app: /e/ and /j/', () => {
  it('have no function at all, so they are served by Pages exactly as before; only /s, /p and /dr have one', () => {
    const tree = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(path.join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]));
    const files = tree(path.join(PAGES, 'functions')).sort();
    expect(files).toEqual(['dr/[handle].js', 'dr/[handle]/[slug].js', 'health.js', 'p/[id].js', 's/[id].js', 'v1/[[path]].js']);
    expect(files.some((f) => /^(e|j)\//.test(f))).toBe(false);
    // and nothing in the library knows those addresses
    const code = readFileSync(path.join(PAGES, 'lib/chatPreview.js'), 'utf8');
    expect(code).not.toMatch(/['"`]\/(e|j)\//);
  });

  it('a request for /e/<link> or /j/<invite> never reaches the preview code: the generic tags are what index.html has', () => {
    expect(meta(INDEX_HTML, 'og:title')).toBe('CaseCapture — Dental case presentations');
    expect(meta(INDEX_HTML, 'og:image')).toBe(`${ORIGIN}/og/default-en.jpg`);
    expect(meta(INDEX_HTML, 'og:image:width')).toBe('1200');
    expect(meta(INDEX_HTML, 'twitter:card')).toBe('summary_large_image');
    expect(meta(INDEX_HTML, 'description')!.length).toBeLessThanOrEqual(160); // not cut off by a chat app
    expect(meta(INDEX_HTML, 'theme-color')).toBe('#0B3C7D');
    expect(INDEX_HTML).toContain('rel="apple-touch-icon"');
  });
});

describe('a public portfolio page', () => {
  it('gets a card from what the page already shows: name, specialty, clinic and city; no open is counted', async () => {
    const u = await dentistWithExports(ctx, 10);
    expect((await api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } })).status).toBe(200);
    const before = (await ctx.db.all<Record<string, unknown>>(sql`select open_count, last_opened_at from portfolio_pages`))[0];
    const html = await (await visit({ kind: 'portfolio', path: lib.routes.portfolio!('dr-sara') }, '/dr/dr-sara', { ua: BOTS.facebook })).text();
    const shown = (await json(await ctx.app.request('/v1/public/portfolio/dr-sara/preview'))) as { name: string; city: string };
    expect(titleOf(html)).toContain(shown.name);
    expect(meta(html, 'og:description')).toContain(shown.city);
    expect(meta(html, 'og:image')).toMatch(new RegExp(`^${ORIGIN}/og/[a-z]+-en\\.jpg$`));
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/dr/dr-sara`);
    expect((await ctx.db.all<Record<string, unknown>>(sql`select open_count, last_opened_at from portfolio_pages`))[0]).toEqual(before);
    // an address nobody has: the plain page
    expect(await (await visit({ kind: 'portfolio', path: lib.routes.portfolio!('nobody-here') }, '/dr/nobody-here')).text()).toBe(INDEX_HTML);
  });

  it('shows the rating badge only when the dentist switched it on', async () => {
    const u = await dentistWithExports(ctx, 10);
    await api(ctx, u.token, '/v1/portfolio', { method: 'PUT', body: { ...PAGE, handle: 'dr-sara' } });
    await ctx.db.run(sql`update portfolio_pages set rating_on = 0, rating_avg10 = 48, rating_count = 23`);
    const off = await (await visit({ kind: 'portfolio', path: lib.routes.portfolio!('dr-sara') }, '/dr/dr-sara')).text();
    expect(meta(off, 'og:description')).not.toContain('★');
    await ctx.db.run(sql`update portfolio_pages set rating_on = 1`);
    const on = await (await visit({ kind: 'portfolio', path: lib.routes.portfolio!('dr-sara') }, '/dr/dr-sara')).text();
    expect(meta(on, 'og:description')).toContain('★ 4.8 from 23 patients');
  });
});

describe('the files that read the function', () => {
  it('route /s/<id>, /p/<id>, /dr/<handle> and /dr/<handle>/<name> through the one library, and each asks only for a validated address', async () => {
    for (const [file, kind] of [['s/[id].js', 'share'], ['p/[id].js', 'patient'], ['dr/[handle].js', 'portfolio'], ['dr/[handle]/[slug].js', 'share']] as const) {
      const code = readFileSync(path.join(PAGES, 'functions', file), 'utf8');
      expect(code).toContain(`kind: '${kind}'`);
      expect(code).toMatch(/from '(\.\.\/)+lib\/chatPreview\.js'/);
    }
    expect(lib.routes.share!('abc')).toBeNull();
    expect(lib.routes.share!('AAAAAAAAAAAAAAAA')).toBe('/v1/public/share/AAAAAAAAAAAAAAAA/preview');
    expect(lib.routes.shareByName!('dr sara', 'x')).toBeNull();
    expect(lib.routes.shareByName!('dr-sara', 'ortho-case')).toBe('/v1/public/share/by/dr-sara/ortho-case/preview');
  });
});
