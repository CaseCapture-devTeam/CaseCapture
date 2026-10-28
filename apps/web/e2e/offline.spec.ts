import { test, expect } from './support/test';
import { fileRow, rowStatus, runCheck } from './support/check';

/**
 * Exports with no internet (Chromium only: it is the engine whose service worker and offline switch Playwright drives reliably).
 * The app is made available offline by its service worker. The big export engines (PowerPoint, web page, story pictures) and the
 * Arabic PDF font engine are NOT in the first download: they are kept the first time they are used online. So:
 *  - after one online English check, English must be made completely offline;
 *  - after one online Arabic check, Arabic must be made completely offline too.
 */

test.use({ serviceWorkers: 'allow' });

test('exports work offline: English after one online English check, Arabic after one online Arabic check', async ({ app, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'service worker and offline switch are driven on Chromium only');
  test.setTimeout(240_000);
  const errors: string[] = [];
  app.on('pageerror', (e) => errors.push(e.message));

  await test.step('online: the app is installed and the English engines are warmed', async () => {
    // The service worker must already be controlling this page before the heavy export-check chunk is requested;
    // otherwise the modulepreload / dynamic import of that first visit bypasses the worker and is not cached.
    await app.goto('/');
    await app.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => app.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 60_000 }).toBe(true);
    await app.goto('/export-check');
    await expect(app.getByTestId('check-device')).toBeVisible();
    await runCheck(app, { lang: 'en' });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `English ${id} online`).toBe('pass');
  });

  await test.step('offline: English is made in full', async () => {
    await app.waitForTimeout(500);
    await context.setOffline(true);
    await app.waitForTimeout(500);
    await app.reload();
    await expect(app.getByTestId('check-device')).toBeVisible({ timeout: 30_000 });
    await runCheck(app, { lang: 'en' });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `English ${id} offline`).toBe('pass');
  });

  await test.step('online: one Arabic check is made, which keeps its engine and fonts', async () => {
    await context.setOffline(false);
    await app.reload();
    await runCheck(app, { lang: 'ar' });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `Arabic ${id} online`).toBe('pass');
    // The service worker caches the heavy files asynchronously; give it a moment to finish writing before we cut the network.
    await app.waitForTimeout(1500);
  });

  await test.step('offline again: English and Arabic are made in full', async () => {
    await context.setOffline(true);
    await app.reload();
    await expect(app.getByTestId('check-device')).toBeVisible();
    await runCheck(app, { lang: 'en' });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `English ${id} offline`).toBe('pass');
    await app.getByRole('radio', { name: 'العربية' }).click();
    await app.getByRole('button', { name: 'Run again' }).click();
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) await expect(app.locator(`[data-row="${id}"]`)).toHaveAttribute('data-status', /^(waiting|running)$/, { timeout: 5_000 });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) await expect(app.locator(`[data-row="${id}"]`)).toHaveAttribute('data-status', /^(pass|fail)$/, { timeout: 90_000 });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `Arabic ${id} offline`).toBe('pass');
  });

  expect(errors, 'uncaught errors').toEqual([]);
});
