import { webcrypto } from 'node:crypto';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect } from './support/test';
import { TEST_USER, authPayload } from './fixtures/api';

/**
 * The "link for another app" (VERSION 2: /e/<link>#<key>, only for the dentist's own signed-in devices, no PIN) in the real build, framed by a page on ANOTHER SITE, the way a clinic system
 * would show it. The server's answers come from inside the browser (the sign-in cookie's route wants the X-CC-Auth header; the link's routes want the owner's access pass and answer anybody
 * else with the one 404), the case is a made-up one sealed here exactly the way the app seals it.
 *
 * What it proves in a real engine, inside a cross-site frame: the case opens as the shared case PAGE (a frame inside the frame) with edit buttons; a tick leaves as one sealed entry with the
 * owner's pass; a device that is not signed in is told to sign in (the button opens the sign-in as a page of its own); a browser that must ask for storage access shows ONE button and works after
 * the tap; one that can never allow it ends in "open in my CaseCapture app"; another account sees "does not open on this account"; the key is in no address; a phone whose app needs
 * longer than 12 seconds to start is NOT thrown back to the start (the blank box of the first test).
 */

const LINK_ID = 'E2eLinkIdE2eLink';
const TEAM_ID = 'CASEIDCASEIDCASE';
const PASS = 'e2e-access-pass'; // the owner's pass (fixtures/api.ts)
const b64url = (u8: Uint8Array) => Buffer.from(u8).toString('base64url');
const KEY_BYTES = webcrypto.getRandomValues(new Uint8Array(32));
const KEY = b64url(KEY_BYTES);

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
      plan: [{ id: 'row-appliance', label: 'Appliance', values: ['Crown'] }],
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
  body: string | null;
}

interface Server {
  seen: Seen[];
  /** Who the sign-in cookie names right now: the owner, another account, or nobody. */
  signedAs: 'owner' | 'other' | null;
  /** The entries the link's page wrote. */
  entries: Seen[];
}

/** The sign-in cookie's route and the link's routes, answered in the browser the way the real server answers them. */
async function routeServer(context: BrowserContext, bytes: Buffer, signedAs: Server['signedAs'] = 'owner'): Promise<Server> {
  const server: Server = { seen: [], signedAs, entries: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await context.route('**/v1/**', (r) => json(r, { error: { code: 'not_found', message: 'e2e' } }, 404));
  await context.route('**/v1/auth/refresh', async (route) => {
    const req = route.request();
    const headers = await req.allHeaders();
    server.seen.push({ url: new URL(req.url()).pathname, method: req.method(), headers, body: null });
    if (headers['x-cc-auth'] !== '1') return json(route, { error: { code: 'forbidden_call', message: 'no' } }, 403);
    if (server.signedAs === null) return json(route, { error: { code: 'invalid_refresh', message: 'no sign-in' } }, 401);
    const owner = await authPayload();
    return json(route, server.signedAs === 'owner' ? owner : { ...owner, user: { ...TEST_USER, id: 'someone-else' }, accessToken: 'other-pass' });
  });
  await context.route(`**/v1/team-link/${LINK_ID}**`, async (route) => {
    const req = route.request();
    const headers = await req.allHeaders();
    const url = new URL(req.url());
    const seen: Seen = { url: url.pathname + url.search, method: req.method(), headers, body: req.postData() };
    server.seen.push(seen);
    const pass = /^Bearer (.+)$/.exec(headers.authorization ?? '')?.[1];
    if (!pass) return json(route, { error: { code: 'unauthorized', message: 'no pass' } }, 401);
    if (pass !== PASS) return json(route, { error: { code: 'team_link_gone', message: 'gone' } }, 404);
    const path = url.pathname.slice(`/v1/team-link/${LINK_ID}`.length);
    if (path === '/body') return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { ETag: '"1"' }, body: bytes });
    if (path === '/entries' && req.method() === 'POST') {
      server.entries.push(seen);
      return json(route, { seq: server.entries.length }, 201);
    }
    if (path === '') {
      const now = Date.now();
      return json(route, {
        case: { id: TEAM_ID, leadId: TEST_USER.id, leadName: 'Dr. Lead', role: 'contributor', allowExport: false, bodyRev: 1, bodySize: bytes.length, entryCount: 0, memberCount: 0, createdAt: now, activeAt: now, changedAt: now, endsAt: now + 90 * 86_400_000, lastSeq: 0 },
        role: 'contributor',
        members: [{ userId: TEST_USER.id, name: 'Dr. Lead', specialty: null, role: 'lead', stageGrant: null, joinedAt: now, removedAt: null }],
        entries: [],
        more: false,
      });
    }
    return json(route, { error: { code: 'not_found', message: 'e2e' } }, 404);
  });
  return server;
}

const APP = 'https://casecapture-e2e.test';
const PARENT = 'https://clinic-system.test';

/**
 * A page on another SITE that frames the link, the way a clinic system does. Both sites are made-up secure (https) addresses answered inside the browser: the app's files come from the real
 * preview server through a pass-through, the framing page is a few lines of HTML. (A page on a made-up address cannot frame the local address directly - Chromium's local-network check refuses
 * it - and a plain http address has no Web Crypto; this keeps the real cross-site situation: two different sites, the frame with a storage of its own.)
 */
async function frameFromOtherSite(page: Page, context: BrowserContext, address: string, hold?: (url: URL) => Promise<void>): Promise<void> {
  const real = new URL(address);
  await context.route(`${APP}/**`, async (route) => {
    const url = new URL(route.request().url());
    // the server's answers come from the routes registered earlier
    if (url.pathname.startsWith('/v1/')) return route.fallback();
    if (hold) await hold(url);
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

/** The browser's storage-access questions, answered the way a given browser answers them (for the frame's pages only). */
async function storageBrowser(context: BrowserContext, kind: 'has-access' | 'asks' | 'none'): Promise<{ granted: () => boolean; asked: () => number }> {
  let granted = false;
  let asked = 0;
  await context.exposeFunction('ccStorageGrant', () => {
    asked += 1;
    granted = true;
  });
  await context.addInitScript((k) => {
    if (location.hostname !== 'casecapture-e2e.test') return;
    const proto = Document.prototype as unknown as Record<string, unknown>;
    if (k === 'none') {
      proto.requestStorageAccess = undefined;
      proto.hasStorageAccess = undefined;
      return;
    }
    proto.hasStorageAccess = async () => k === 'has-access';
    proto.requestStorageAccess = async () => {
      await (window as unknown as { ccStorageGrant: () => Promise<void> }).ccStorageGrant();
    };
  }, kind);
  return { granted: () => granted, asked: () => asked };
}

const inner = (page: Page) => page.frameLocator('iframe[title="case"]').frameLocator('iframe[data-frame]');
const outer = (page: Page) => page.frameLocator('iframe[title="case"]');

test.describe('the link for another app, framed by another site (real browser)', () => {
  test('the owner\'s device: the case opens as the shared case page with edit buttons; a tick leaves as one sealed entry with the pass; the key is in no address', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const view = inner(page);
    await expect(view.locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
    // no PIN, no team page
    await expect(outer(page).getByTestId('link-pin')).toHaveCount(0);
    await expect(outer(page).getByTestId('team-header')).toHaveCount(0);
    const ticks = view.locator('[data-ed="tick"]');
    await expect(ticks.first()).toBeAttached();
    expect(await ticks.count()).toBe(3);
    await expect(view.locator('[data-ed="plan"]')).toHaveCount(1);

    await ticks.first().click();
    await expect.poll(() => net.entries.length, { timeout: 20_000 }).toBe(1);
    const sent = net.entries[0]!;
    expect(sent.headers.authorization).toBe(`Bearer ${PASS}`);
    expect(sent.headers['x-link-token']).toBeUndefined();
    const body = JSON.parse(sent.body!) as { kind: string; data: string };
    expect(body.kind).toBe('step');
    // sealed: nothing of the case in the clear
    expect(sent.body).not.toContain('Access cavity');
    expect(sent.body).not.toContain('Zainab');
    await expect(outer(page).getByText(/Marked done/)).toBeVisible({ timeout: 20_000 });
    await expect(outer(page).getByRole('button', { name: 'Undo' })).toBeVisible();

    // the sign-in cookie's route was called with the header only our own app sends; the key is in no address anywhere
    expect(net.seen.find((s) => s.url === '/v1/auth/refresh')!.headers['x-cc-auth']).toBe('1');
    for (const s of net.seen) expect(s.url).not.toContain(KEY);
  });

  test('a device that is not signed in is told to sign in first; the button opens the sign-in as a page of its own; one tap later the case opens', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody(), null);
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-signin')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('Sign in to CaseCapture on this device first');
    const opened = context.waitForEvent('page');
    await frame.getByTestId('link-signin').click();
    const popup = await opened;
    expect(new URL(popup.url()).pathname).toBe('/login');
    await popup.close();
    net.signedAs = 'owner';
    await frame.getByTestId('link-signin-again').click();
    await expect(inner(page).locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
  });

  test('a browser that asks first: ONE button, the tap asks the browser, then the case opens', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody(), null);
    const browser = await storageBrowser(context, 'asks');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-storage')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('Continue with your CaseCapture account');
    expect(browser.asked()).toBe(0); // never asked without a tap
    // the cookie reaches the frame once the person agreed
    net.signedAs = 'owner';
    await frame.getByTestId('link-storage').click();
    await expect.poll(() => browser.asked()).toBe(1);
    await expect(inner(page).locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
  });

  test('an app\'s own browser that can never allow it ends in "open in my CaseCapture app", which opens the case as a page of its own', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody(), null);
    await storageBrowser(context, 'none');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-open-in-app')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('This app cannot show your CaseCapture inside it');
    const opened = context.waitForEvent('page');
    await frame.getByTestId('link-open-in-app').click();
    const popup = await opened;
    expect(new URL(popup.url()).pathname).toBe(`/cases/shared/${TEAM_ID}`);
    await popup.close();
  });

  test('a device signed in to ANOTHER account sees "does not open on this account" and nothing of the case', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody(), 'other');
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.locator('body')).toContainText('does not open on this account', { timeout: 40_000 });
    await expect(frame.locator('body')).not.toContainText('Zainab');
    await expect(frame.locator('iframe[data-frame]')).toHaveCount(0);
  });

  test('in Arabic the page around and the page inside are right-to-left, and the buttons have Arabic names', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}&lang=ar#${KEY}`);
    const view = inner(page);
    await expect(view.locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
    await expect(view.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(view.locator('[data-ed="tick"]').first()).toHaveAttribute('aria-label', /^علّم كمنجز: /);
  });

  test('a phone whose app needs longer than 12 seconds to start is NOT thrown back to the start: the frame loads once and the case appears', async ({ page, context, baseURL }) => {
    test.setTimeout(150_000);
    await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    let documents = 0;
    let held = false;
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`, async (url) => {
      if (url.pathname.startsWith('/e/')) documents += 1;
      // the app's main file arrives after 15 seconds (a slow phone): the old guard gave up at 12 s, dropped the cache and loaded the page again
      if (!held && /\/assets\/index\.js$/.test(url.pathname)) {
        held = true;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    });
    await expect(inner(page).locator('body')).toContainText('Zainab E2E Patient', { timeout: 90_000 });
    expect(documents).toBe(1);
  });
});
