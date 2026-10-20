import { writeFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { TEST_LOGIN } from '../fixtures/api';
import { startUpdateServer, type UpdateServer } from './server';

/**
 * "The latest version, without any key press": the app (build A) is open under A's offline worker, the site is switched to build B (a publish), and the
 * page must end up RUNNING B (B's page and B's code) by itself, for each way an update is noticed:
 *   - open: the app is opened again (a navigation under the old worker, like tapping the app's icon);
 *   - live: the server's pulse announces the new build while the app is open (features/pulse -> noteServerBuild);
 *   - poll: the app's own look at /version.json (when it comes back to the front, every 2 minutes).
 * Each on a normal network, a slow phone network (every answer late and slow, the worker's downloads too), and with the new offline worker not reachable
 * yet for a while (the case where the old worker serves the old copy again after the "Updating…" ring).
 */

type Way = 'open' | 'live' | 'poll';
type Net = 'normal' | 'slow' | 'worker-late';

const SLOW = { latencyMs: 350, bytesPerSec: 160 * 1024 };

/** "<page build>/<code build>" of what is on the screen now ("…" while a new page is loading). */
async function running(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => `${document.querySelector('meta[name="cc-build"]')?.getAttribute('content') ?? '?'}/${(globalThis as { __ccE2EBuild?: string }).__ccE2EBuild ?? '?'}`);
  } catch {
    return '…';
  }
}

async function installedAndInCharge(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 60_000 }).toBe(true);
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('input[name="username"]').fill(TEST_LOGIN.identifier);
  await page.locator('input[name="password"]').fill(TEST_LOGIN.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), undefined, { timeout: 30_000 });
}

const ways: Way[] = ['open', 'live', 'poll'];
const nets: Net[] = ['normal', 'slow', 'worker-late'];

for (const way of ways) {
  for (const net of nets) {
    test(`${way} · ${net}: the page ends on the new build by itself`, async ({ browser }, testInfo) => {
      const server: UpdateServer = await startUpdateServer();
      const context = await browser.newContext({ baseURL: server.url, serviceWorkers: 'allow' });
      const page = await context.newPage();
      const consoleLines: string[] = [];
      const t0 = Date.now();
      page.on('console', (m) => consoleLines.push(`${((Date.now() - t0) / 1000).toFixed(1)} [${m.type()}] ${m.text()}`));
      page.on('framenavigated', (f) => {
        if (f === page.mainFrame()) consoleLines.push(`${((Date.now() - t0) / 1000).toFixed(1)} [navigated] ${f.url()}`);
      });
      try {
        // build A, installed: the offline worker is in charge of the page
        if (way === 'live') await signIn(page);
        else await page.goto('/login');
        await installedAndInCharge(page);
        // opened again under the worker, like an installed app is every day
        await page.reload();
        await expect.poll(() => running(page)).toBe('e2e-A/A');
        expect(await page.evaluate(() => !!navigator.serviceWorker.controller), 'the old worker controls the page').toBe(true);

        // the publish
        if (net === 'slow') server.setSlow(SLOW);
        server.switchTo('B', { workerLagMs: net === 'worker-late' ? 25_000 : 0 });

        if (way === 'open') await page.goto('/login').catch(() => undefined);
        // nothing else is done by hand: only "the app came back to the front" for the poll (it is throttled to once per 30 s by the app itself)
        await expect
          .poll(
            async () => {
              if (way === 'poll') await page.evaluate(() => window.dispatchEvent(new Event('focus'))).catch(() => undefined);
              return running(page);
            },
            { timeout: 180_000, intervals: [1000, 2000, 3000] },
          )
          .toBe('e2e-B/B');

        // and it stays there: no reload loop
        let navigations = 0;
        page.on('framenavigated', (f) => {
          if (f === page.mainFrame()) navigations++;
        });
        await page.waitForTimeout(6000);
        expect(await running(page)).toBe('e2e-B/B');
        expect(navigations, 'no further reloads once on the new build').toBe(0);
      } finally {
        // kept beside the trace (test-results-update/<test>/): what the server served, and what the page said
        writeFileSync(testInfo.outputPath('server.log'), server.log.join('\n'));
        writeFileSync(testInfo.outputPath('console.log'), consoleLines.join('\n'));
        await context.close();
        await server.close();
      }
    });
  }
}

test('offline: the installed app still opens from its saved copy (the page from the network first never breaks this)', async ({ browser }, testInfo) => {
  // Playwright's WebKit cannot open any page offline through a service worker ("WebKit encountered an internal error", the code before this fix too), so
  // like offline.spec.ts this runs on Chromium only.
  test.skip(testInfo.project.name !== 'chromium', 'offline with a service worker is driven on Chromium only');
  const server: UpdateServer = await startUpdateServer();
  const context = await browser.newContext({ baseURL: server.url, serviceWorkers: 'allow' });
  const page = await context.newPage();
  try {
    await page.goto('/login');
    await installedAndInCharge(page);
    await page.reload();
    await expect.poll(() => running(page)).toBe('e2e-A/A');
    await context.setOffline(true);
    // a new publish while offline changes nothing either: the saved copy opens, with its own files
    server.switchTo('B');
    await page.goto('/cases');
    await expect.poll(() => running(page)).toBe('e2e-A/A');
    await expect(page.locator('#root')).not.toBeEmpty({ timeout: 30_000 });
    // no update screen left on top of the app
    await page.waitForTimeout(4000);
    await expect(page.locator('#cc-boot')).toHaveCount(0);
  } finally {
    writeFileSync(testInfo.outputPath('server.log'), server.log.join('\n'));
    await context.close();
    await server.close();
  }
});
