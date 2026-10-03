import { test, expect } from './support/test';
import { fileRow, rowStatus, runCheck } from './support/check';

/**
 * Exports with no internet (Chromium only: it is the engine whose service worker and offline switch Playwright drives reliably).
 * The app is made available offline by its service worker. The English engines are in that first download; the Arabic PDF's font engine
 * and fonts are NOT (they are big): they are kept the first time an Arabic PDF is made online. So:
 *  - after one online visit, English must be made completely offline;
 *  - the very first Arabic PDF made offline must fail politely (that one file only, the page stays alive), and
 *  - once an Arabic PDF has been made online, Arabic must work offline too.
 */

test.use({ serviceWorkers: 'allow' });

test('exports work offline: English at once, Arabic after one online Arabic PDF', async ({ app, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'service worker and offline switch are driven on Chromium only');
  test.setTimeout(240_000);
  const errors: string[] = [];
  app.on('pageerror', (e) => errors.push(e.message));

  await test.step('online: the app is installed in the browser', async () => {
    await app.goto('/export-check');
    await expect(app.getByTestId('check-device')).toBeVisible();
    // the service worker is active and in charge of this page (its first download is complete when it activates)
    await app.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => app.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 20_000 }).toBe(true);
    await expect.poll(() => app.evaluate(async () => (await caches.keys()).length > 0)).toBe(true);
  });

  await test.step('offline, Arabic for the first time: the PDF fails politely, everything else is made', async () => {
    await context.setOffline(true);
    await app.reload();
    await expect(app.getByTestId('check-device')).toBeVisible();
    await runCheck(app, { lang: 'ar' });
    expect(await rowStatus(app, 'pptx'), 'PowerPoint offline').toBe('pass');
    expect(await rowStatus(app, 'html'), 'web page offline').toBe('pass');
    expect(await rowStatus(app, 'story'), 'story picture offline').toBe('pass');
    expect(await rowStatus(app, 'pdf'), 'the Arabic PDF cannot be made yet').toBe('fail');
    const message = (await app.locator('[data-row="pdf"]').innerText()).replace(/\s+/g, ' ');
    testInfo.annotations.push({ type: 'first Arabic PDF offline says', description: message });
    expect(message, 'the row says it did not work').toContain('Did not work');
    // a reason is given, and the page is alive: the other files are offered and the check can be run again
    expect(message.length, 'a reason is shown').toBeGreaterThan('PDF Did not work (0.0 s)'.length + 5);
    await expect(fileRow(app, 'pptx')).toBeVisible();
    await expect(app.getByRole('button', { name: 'Run again' })).toBeEnabled();
    await expect(app.getByRole('alert')).toHaveCount(0);
  });

  await test.step('online: one Arabic PDF is made, which keeps its engine and fonts', async () => {
    await context.setOffline(false);
    await app.reload();
    await runCheck(app, { lang: 'ar' });
    expect(await rowStatus(app, 'pdf'), 'the Arabic PDF online').toBe('pass');
    // the runtime cache is filled by the service worker; give it a moment to finish writing
    await expect.poll(() => app.evaluate(async () => (await caches.keys()).includes('pdf-arabic') && (await (await caches.open('pdf-arabic')).keys()).length >= 2), { timeout: 20_000 }).toBe(true);
  });

  await test.step('offline again: English and Arabic are made in full', async () => {
    await context.setOffline(true);
    await app.reload();
    await expect(app.getByTestId('check-device')).toBeVisible();
    await runCheck(app, { lang: 'en' });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `English ${id} offline`).toBe('pass');
    await app.getByRole('radio', { name: 'العربية' }).click();
    await app.getByRole('button', { name: 'Run again' }).click();
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) await expect(app.locator(`[data-row="${id}"]`)).toHaveAttribute('data-status', /^(pass|fail)$/, { timeout: 90_000 });
    for (const id of ['pptx', 'pdf', 'html', 'story'] as const) expect(await rowStatus(app, id), `Arabic ${id} offline`).toBe('pass');
  });

  expect(errors, 'uncaught errors').toEqual([]);
});
