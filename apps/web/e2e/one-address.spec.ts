import type { BrowserContext, Page, Route } from '@playwright/test';
import { DRIVE_SCOPE } from '@casecapture/shared';
import { test, expect, signIn } from './support/test';
import { TEST_USER, appConfig, signLicence } from './fixtures/api';
import { HttpDrive } from '../src/features/drive/driveHttpFake';

/**
 * ONE ADDRESS ONLY, end to end in a real browser (run with `npx playwright test -c e2e/one-address.config.ts`, which builds the app for it).
 * The app is served at two local addresses: 127.0.0.1 stands in for the OLD test address and localhost is the MAIN address (the build is told so, see
 * src/app/testHosts.ts). A browser keeps its data per address, so this is the real situation of a dentist's device with work on the old address.
 * The server's answers (sign-in, settings, Drive token) and Google Drive itself are made up inside the browser; nothing leaves the machine.
 *
 * Proved here: (a) nothing unsent: the device moves at once, keeping the path, the query and the key after #, and link pages too; the old address's
 * background worker is removed. (b) an unsent case: it is sent to Drive, then the device moves. (c) it cannot be sent: the screen offers a backup
 * file (a real download) and waits; nothing is deleted; "Move anyway" moves. (d) a tap on a notification opens the main address, from a worker that
 * lives on the old one.
 */
const port = process.env.OTHER_PORT ?? '4795';
const OLD = `http://127.0.0.1:${port}`;
const MAIN = `http://localhost:${port}`;

test.skip(process.env.ONE_ADDRESS_E2E !== '1', 'run with e2e/one-address.config.ts');

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** The Drive imitation reads header names in their usual capitals (`Content-Type`); a browser reports them in lower case. */
const titleCase = (h: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.replace(/(^|-)(\w)/g, (_m, a: string, b: string) => a + b.toUpperCase()), v]));

interface Server {
  pushRemoved: string[];
  drive: HttpDrive;
}

/** The made-up server for this spec: a licence that includes the Drive backup, a Google client id, the Drive token swap, and Google Drive itself. */
async function server(context: BrowserContext): Promise<Server> {
  const state: Server = { pushRemoved: [], drive: new HttpDrive() };
  const licence = await signLicence({ features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true } });
  const payload = { user: TEST_USER, accessToken: 'e2e-access-pass', licence };
  await context.route('**/v1/**', async (route, request) => {
    const path = new URL(request.url()).pathname.replace(/^\/v1/, '');
    if (path === '/auth/login' || path === '/auth/refresh' || path === '/auth/register') return json(route, payload);
    if (path === '/app-config') return json(route, { ...appConfig(), driveClientId: 'e2e-client-id' });
    if (path === '/licence') return json(route, { licence });
    if (path === '/sync') return json(route, { accepted: [], licence, notifications: [], announcements: [] });
    if (path === '/me/drive') return json(route, { ok: true });
    if (path === '/drive/token') return json(route, { accessToken: 'drive-access', expiresIn: 3600, refreshToken: 'drive-refresh', scope: DRIVE_SCOPE });
    if (path === '/me/push' && request.method() === 'DELETE') {
      state.pushRemoved.push((request.postDataJSON() as { endpoint: string }).endpoint);
      return json(route, { ok: true });
    }
    return route.fallback();
  });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  await context.route(/^https:\/\/www\.googleapis\.com\//, async (route, request) => {
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let res: Response;
    try {
      res = await state.drive.fetch(request.url(), { method: request.method(), headers: titleCase(request.headers()), body: request.postDataBuffer() ? new Uint8Array(request.postDataBuffer()!) : undefined });
    } catch (e) {
      if (process.env.DEBUG_MOVE) console.log('DRIVE FAKE THREW', request.method(), request.url(), e);
      return route.abort('failed');
    }
    return route.fulfill({ status: res.status, headers: { ...Object.fromEntries(res.headers), ...cors }, body: Buffer.from(await res.arrayBuffer()) });
  });
  return state;
}

/** Puts the old address in the state of a dentist who worked there: signed in, with one case made after its last backup. The move is switched off while this is done (test builds only). */
async function workOnOldAddress(page: Page, opts: { driveConnected: boolean }): Promise<string> {
  await page.goto('/favicon.svg');
  await page.evaluate(() => localStorage.setItem('cc.e2eStay', '1'));
  await signIn(page);
  const caseId = await page.evaluate<string>(`(async () => {
    const repo = await import('/src/features/cases/repo.ts');
    const stores = await import('/src/app/stores.ts');
    const base = await import('/src/storage/db.ts');
    const c = repo.blankCase(stores.getSpecialty('endo'));
    c.patient.name = 'Zainab E2E Patient';
    await repo.saveCase(c);
    if (${opts.driveConnected}) {
      await base.kvSet('drive.auth', { refreshToken: 'drive-refresh', accessToken: 'drive-access', expiresAt: Date.now() + 3600000, scope: 'https://www.googleapis.com/auth/drive.file', email: 'dentist@example.test', connectedAt: Date.now() });
    }
    const row = await base.db.cases.get(c.id);
    if (!row || row.dirty !== 1) throw new Error('the case is not waiting for backup');
    return c.id;
  })()`);
  return caseId;
}

/** Switches the "stay" off and opens the old address the way a bookmark would. */
async function openOldAddress(page: Page, path: string) {
  await page.evaluate(() => localStorage.removeItem('cc.e2eStay'));
  await page.goto(`${OLD}${path}`, { waitUntil: 'commit' });
}

test.describe('one address only: the old address moves to the main one', () => {
  test('(a) nothing unsent: moves at once, keeps the path, the query and the key after #; link pages too; the app never starts there', async ({ page }) => {
    const oldCalls: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith(`${OLD}/v1/`)) oldCalls.push(r.url());
    });
    await page.goto(`${OLD}/cases?tab=journey#KEY123&l=ar`);
    await page.waitForURL(`${MAIN}/cases?tab=journey#KEY123&l=ar`);
    await page.goto(`${OLD}/s/AbCdEf#sharedKey`);
    await page.waitForURL(`${MAIN}/s/AbCdEf#sharedKey`);
    await page.goto(`${OLD}/p/AbCdEfGhIjKlMnOp#patientKey&l=en`);
    await page.waitForURL(`${MAIN}/p/AbCdEfGhIjKlMnOp#patientKey&l=en`);
    expect(oldCalls).toEqual([]);
  });

  test('(b) an unsent case: it is sent to Google Drive first, then the device moves', async ({ page, context }) => {
    const srv = await server(context);
    const caseId = await workOnOldAddress(page, { driveConnected: true });
    expect(srv.drive.requests).toBe(0);
    page.on('console', (m) => process.env.DEBUG_MOVE && console.log('PAGE', m.type(), m.text().slice(0, 300)));
    page.on('requestfailed', (r) => process.env.DEBUG_MOVE && console.log('FAILED', r.url(), r.failure()?.errorText));
    await openOldAddress(page, '/cases/new?tab=x#frag');
    // (the move screen may be too quick to catch; what matters is the end)
    await page.waitForURL(`${MAIN}/cases/new?tab=x#frag`, { timeout: 90_000 });
    expect(srv.drive.requests).toBeGreaterThan(0);
    const holdsCase = [...srv.drive.items.values()].some((item) => item.content.toString('utf8').includes(caseId) || Object.values(item.appProperties).includes(caseId));
    expect(holdsCase, 'Google Drive holds the case that was only on the old address').toBe(true);
  });

  test('(c) it cannot be sent (Drive not connected): the screen offers a backup file, waits, deletes nothing; "Move anyway" moves', async ({ page, context }) => {
    await server(context);
    await workOnOldAddress(page, { driveConnected: false });
    await openOldAddress(page, '/cases/xyz?tab=a#key9');
    const screen = page.locator('#cc-move');
    await expect(screen).toContainText('Some of your work is only on this device', { timeout: 90_000 });
    // it does not move on its own
    await page.waitForTimeout(2500);
    expect(page.url().startsWith(OLD)).toBe(true);
    // a real backup file is made
    const download = page.waitForEvent('download');
    await screen.getByRole('button', { name: 'Save a backup file first' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^CaseCapture-backup-\d{4}-\d{2}-\d{2}\.ccbackup$/);
    await expect(screen).toContainText('Backup file saved. You can move now.');
    // nothing was deleted from the old address
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
    expect(dbs.some((n) => n?.startsWith('casecapture_') && n !== 'casecapture_meta')).toBe(true);
    await screen.getByRole('button', { name: 'Move anyway' }).click();
    await page.waitForURL(`${MAIN}/cases/xyz?tab=a#key9`);
  });

  test('(c2) Arabic: the same screen, right to left', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await server(context);
    await page.goto('/favicon.svg');
    await page.evaluate(() => localStorage.setItem('cc.lang', 'ar'));
    await workOnOldAddress(page, { driveConnected: false });
    await page.evaluate(() => localStorage.setItem('cc.lang', 'ar'));
    await openOldAddress(page, '/cases');
    const screen = page.locator('#cc-move');
    await expect(screen).toContainText('بعض أعمالك موجودة على هذا الجهاز فقط', { timeout: 90_000 });
    await expect(screen).toHaveAttribute('dir', 'rtl');
    await expect(screen.getByRole('button', { name: 'احفظ ملف نسخة احتياطية أولًا' })).toBeVisible();
    await page.screenshot({ path: 'test-results/move-screen-ar.png' });
  });
});

test.describe('one address only: a notification opens the main address', () => {
  test.use({ serviceWorkers: 'allow' });

  test('(a2) the background worker of the old address is removed on the way out (so nothing there can wake up and open it)', async ({ page }) => {
    await page.goto('/favicon.svg');
    await page.evaluate(() => localStorage.setItem('cc.e2eStay', '1'));
    const regs = await page.evaluate(async () => {
      await navigator.serviceWorker.register('/push-sw.js');
      await navigator.serviceWorker.ready;
      return (await navigator.serviceWorker.getRegistrations()).length;
    });
    expect(regs).toBe(1);
    await openOldAddress(page, '/cases');
    await page.waitForURL(`${MAIN}/cases`);
    await page.goto('/favicon.svg');
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  });

  test('(d) a tap on a team notice and on a patient notice, from a worker that lives on the OLD address, opens https://casecapture.pro', async ({ page, context }) => {
    await page.goto('/favicon.svg');
    await page.evaluate(() => localStorage.setItem('cc.e2eStay', '1'));
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/push-sw.js');
      await navigator.serviceWorker.ready;
    });
    const worker = context.serviceWorkers().find((w) => w.url().endsWith('/push-sw.js')) ?? (await context.waitForEvent('serviceworker'));
    const opened = await worker.evaluate(async () => {
      const seen: string[] = [];
      (self as unknown as { clients: { openWindow: (u: string) => Promise<void> } }).clients.openWindow = async (u: string) => void seen.push(u);
      for (const url of ['/cases/shared/tc-1?tab=journey&comments=p%3A1', '/p/AbCdEfGhIjKlMnOp#KEYKEY&l=en', '/subscription', 'https://evil.example/']) {
        const event = new Event('notificationclick') as Event & { notification: unknown; waitUntil: (p: Promise<unknown>) => void };
        let pending: Promise<unknown> = Promise.resolve();
        event.notification = { close() {}, data: { url } };
        event.waitUntil = (p) => void (pending = p);
        self.dispatchEvent(event);
        await pending;
      }
      return { seen, origin: self.location.origin };
    });
    expect(opened.origin).toBe(OLD);
    expect(opened.seen).toEqual([
      'https://casecapture.pro/cases/shared/tc-1?tab=journey&comments=p%3A1',
      'https://casecapture.pro/p/AbCdEfGhIjKlMnOp#KEYKEY&l=en',
      'https://casecapture.pro/subscription',
      'https://casecapture.pro/',
    ]);
    for (const u of opened.seen) expect(u).not.toMatch(/pages\.dev|workers\.dev|127\.0\.0\.1|localhost/);
  });
});
