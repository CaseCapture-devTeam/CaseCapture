import { createHash, webcrypto } from 'node:crypto';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect } from './support/test';

/**
 * The "link for another app" (/e/<link>#<key>.<token>) in the real build, framed by a page on ANOTHER SITE, the way a clinic system would show it. The server's answers come from inside the
 * browser (it checks the token and the PIN's proof from the headers like the real routes), the case is a made-up one sealed here exactly the way the app seals it.
 *
 * What it proves in a real engine: the page opens inside a cross-site frame with an empty storage of its own and no cookie; the PIN is asked once and then remembered in the frame's own (partitioned)
 * storage; wrong PINs are counted; the key, the token and the PIN are in no address; and where the frame's storage is refused altogether the page still works (the PIN is asked each time).
 */

const LINK_ID = 'E2eLinkIdE2eLink';
const TOKEN = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const PIN = '4821';

const b64url = (u8: Uint8Array) => Buffer.from(u8).toString('base64url');
const KEY_BYTES = webcrypto.getRandomValues(new Uint8Array(32));
const KEY = b64url(KEY_BYTES);

/** The PIN's proof, made the way the app makes it (see src/features/team/link/crypto.ts). */
async function proofOf(token: string, pin: string, linkId: string): Promise<string> {
  const base = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(`${token}:${pin}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(`casecapture-link-pin:${linkId}`), iterations: 100_000 }, base, 256);
  return b64url(new Uint8Array(bits));
}

/** A shared copy of a made-up case, sealed with the case key ("CCS1" + iv + AES-GCM). */
async function sealedBody(): Promise<Buffer> {
  const stage = (label: string, presets: string[]) => ({ label, presets });
  const body = {
    v: 1,
    showPatient: true,
    foldedSeq: 0,
    caseUpdatedAt: 1_700_000_000_000,
    content: {
      specialty: 'e2e',
      status: 'active',
      casetype: 'Root canal',
      doctor: 'Dr. Lead',
      patient: { gender: 'F', cc: 'Pain on chewing', name: 'Zainab E2E Patient', age: '34', dob: '', fileNo: 'F-77' },
      findings: [],
      problem: {},
      steps: { '0': [{ text: 'Access cavity', hl: false }, { text: 'Locate canals', hl: false }], '1': [{ text: 'Shape the canals', hl: false }] },
      plan: [],
      justify: {},
      notes: { include: false, rows: 12, date: false, wire: false, next: false },
      widgets: {},
      heroId: null,
      beforeIds: [],
      afterIds: [],
    },
    specialty: { id: 'e2e', name: 'Endodontics', nameAr: '', icon: '', desc: '', descAr: '', titles: { problem: 'Problems', steps: 'Steps', plan: 'Plan' }, problem: [], steps: [stage('Phase one', []), stage('Phase two', [])], plan: [], findings: [], cc: [], caseTypes: [], photoCats: [], shots: [], widgets: [] },
    photos: [],
  };
  const key = await webcrypto.subtle.importKey('raw', KEY_BYTES, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(body))));
  const out = new Uint8Array(16 + cipher.length);
  out.set([0x43, 0x43, 0x53, 0x31], 0);
  out.set(iv, 4);
  out.set(cipher, 16);
  return Buffer.from(out);
}

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
}

/** The link's public routes, answered in the browser. */
async function routeLink(context: BrowserContext, proof: string, bytes: Buffer): Promise<{ seen: Seen[]; wrong: () => number }> {
  const seen: Seen[] = [];
  let wrong = 0;
  const tokenOk = createHash('sha256').update(TOKEN).digest('base64url');
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route('**/v1/**', (r) => json(r, { error: { code: 'not_found', message: 'e2e' } }, 404));
  await context.route(`**/v1/public/team-link/${LINK_ID}**`, async (route) => {
    const req = route.request();
    const headers = await req.allHeaders();
    seen.push({ url: new URL(req.url()).pathname + new URL(req.url()).search, method: req.method(), headers });
    const token = headers['x-link-token'];
    if (!token || createHash('sha256').update(token).digest('base64url') !== tokenOk) return json(route, { error: { code: 'team_link_gone', message: 'gone' } }, 404);
    if (wrong >= 5) return json(route, { error: { code: 'team_link_locked', message: 'locked' } }, 423);
    if (headers['x-link-pin'] !== proof) {
      wrong += 1;
      return wrong >= 5 ? json(route, { error: { code: 'team_link_locked', message: 'locked' } }, 423) : json(route, { error: { code: 'team_link_pin', message: 'pin', fields: [{ path: 'triesLeft', code: String(5 - wrong) }] } }, 401);
    }
    const path = new URL(req.url()).pathname.slice(`/v1/public/team-link/${LINK_ID}`.length);
    if (path === '/body') return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { ETag: '"1"' }, body: bytes });
    if (path === '') {
      const now = Date.now();
      return json(route, {
        case: { id: 'CASEIDCASEIDCASE', leadId: 'lead-1', leadName: 'Dr. Lead', role: 'contributor', allowExport: false, bodyRev: 1, bodySize: bytes.length, entryCount: 0, memberCount: 0, createdAt: now, activeAt: now, changedAt: now, endsAt: now + 90 * 86_400_000, lastSeq: 0 },
        role: 'contributor',
        members: [{ userId: 'lead-1', name: 'Dr. Lead', specialty: null, role: 'lead', stageGrant: null, joinedAt: now, removedAt: null }],
        entries: [],
        more: false,
      });
    }
    return json(route, { error: { code: 'not_found', message: 'e2e' } }, 404);
  });
  return { seen, wrong: () => wrong };
}

/**
 * A page on another SITE that frames the link, the way a clinic system does. Both sites are made-up secure (https) addresses answered inside the browser: the app's files come from the real
 * preview server through a pass-through, the framing page is a few lines of HTML. (A page on a made-up address cannot frame the local address directly - Chromium's local-network check refuses
 * it - and a plain http address has no Web Crypto; this keeps the real cross-site situation: two different sites, the frame with a storage of its own.)
 */
async function frameFromOtherSite(page: Page, context: BrowserContext, address: string): Promise<void> {
  const real = new URL(address);
  const APP = 'https://casecapture-e2e.test';
  const PARENT = 'https://clinic-system.test';
  await context.route(`${APP}/**`, async (route) => {
    const url = new URL(route.request().url());
    // the server's answers come from the routes registered earlier
    if (url.pathname.startsWith('/v1/')) return route.fallback();
    const res = await route.fetch({ url: `${real.origin}${url.pathname}${url.search}` });
    return route.fulfill({ response: res });
  });
  await context.route(`${PARENT}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<!doctype html><html><body><h1>Clinic system</h1><iframe title="case" src="${APP}${real.pathname}${real.search}${real.hash}" style="width:420px;height:760px;border:1px solid #888"></iframe></body></html>`,
    }),
  );
  await page.goto(`${PARENT}/`);
}

test.describe('the link for another app, framed by another site (real browser)', () => {
  test('asks for the PIN once, counts wrong ones, shows the case with the patient name, and remembers the PIN in the frame only', async ({ page, context, baseURL }) => {
    const proof = await proofOf(TOKEN, PIN, LINK_ID);
    const net = await routeLink(context, proof, await sealedBody());
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}#${KEY}.${TOKEN}`);
    const frame = page.frameLocator('iframe');

    // a wrong PIN
    await expect(frame.getByTestId('link-pin-input')).toBeVisible({ timeout: 30_000 });
    await frame.getByTestId('link-pin-input').fill('0000');
    await frame.getByTestId('link-pin-go').click();
    await expect(frame.getByTestId('link-pin-error')).toHaveText('That PIN is not right. 4 tries left.');
    // the right one
    await frame.getByTestId('link-pin-input').fill(PIN);
    await frame.getByTestId('link-pin-go').click();
    await expect(frame.getByTestId('team-header')).toBeVisible({ timeout: 30_000 });
    await expect(frame.locator('body')).toContainText('Zainab E2E Patient');
    await expect(frame.locator('body')).toContainText('Can edit');
    expect(net.wrong()).toBe(1);

    // nothing in an address; the credentials only in the two headers; no cookie, no sign-in header
    const addresses = net.seen.map((s) => s.url).join('\n');
    for (const secret of [KEY, TOKEN, PIN, proof]) expect(addresses).not.toContain(secret);
    for (const s of net.seen) {
      expect(s.headers['x-link-token']).toBe(TOKEN);
      expect(s.headers.cookie).toBeUndefined();
      expect(s.headers.authorization).toBeUndefined();
    }

    // the frame is loaded again (the clinic system is reloaded): the PIN is not asked again, the case opens straight away
    await page.reload();
    await expect(page.frameLocator('iframe').getByTestId('team-header')).toBeVisible({ timeout: 30_000 });
    await expect(page.frameLocator('iframe').getByTestId('link-pin')).toHaveCount(0);
    // the PIN's proof is what was kept (never the PIN), under the frame's own storage
    const kept = await page.frames().find((f) => f !== page.mainFrame())!.evaluate((id) => localStorage.getItem(`cc.link.${id}`), LINK_ID);
    expect(kept).toBe(proof);
    expect(kept).not.toContain(PIN);
  });

  test('where the frame\'s storage is refused altogether the page still works (the PIN is asked each time)', async ({ page, context, baseURL }) => {
    const proof = await proofOf(TOKEN, PIN, LINK_ID);
    await routeLink(context, proof, await sealedBody());
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('blocked', 'SecurityError');
        },
      });
    });
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}#${KEY}.${TOKEN}`);
    const frame = page.frameLocator('iframe');
    await frame.getByTestId('link-pin-input').fill(PIN);
    await frame.getByTestId('link-pin-go').click();
    await expect(frame.getByTestId('team-header')).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(page.frameLocator('iframe').getByTestId('link-pin-input')).toBeVisible({ timeout: 30_000 });
  });

  test('five wrong PINs lock the link, in Arabic when the address asks for it', async ({ page, context, baseURL }) => {
    const proof = await proofOf(TOKEN, PIN, LINK_ID);
    await routeLink(context, proof, await sealedBody());
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?lang=ar#${KEY}.${TOKEN}`);
    const frame = page.frameLocator('iframe');
    await expect(frame.getByTestId('link-pin-input')).toBeVisible({ timeout: 30_000 });
    await expect(frame.locator('body')).toContainText('اكتب رمز PIN');
    for (let i = 0; i < 5; i++) {
      await frame.getByTestId('link-pin-input').fill('0000');
      await frame.getByTestId('link-pin-go').click();
      if (i < 4) await expect(frame.getByTestId('link-pin-error')).toBeVisible();
    }
    await expect(frame.locator('body')).toContainText('هذا الرابط مقفل');
  });
});
