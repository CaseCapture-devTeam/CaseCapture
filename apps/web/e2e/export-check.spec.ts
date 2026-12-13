import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { ROWS, deviceInfo, deviceValue, fileRow, primaryOf, rowStatus, runCheck } from './support/check';

/**
 * The "Check exports on this device" page, on every engine and device size: all four files are built by the real export code, the
 * device panel says what the engine really is, and the main button is the one the table in features/export/deliver.ts promises.
 */

interface Caps {
  canSharePdf: boolean;
  savePicker: boolean;
  standalone: boolean;
}
const readCaps = (page: Page): Promise<Caps> =>
  page.evaluate(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    let canSharePdf: boolean;
    try {
      canSharePdf = typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [new File([''], 'sample.pdf', { type: 'application/pdf' })] });
    } catch {
      canSharePdf = false;
    }
    return {
      canSharePdf,
      savePicker: typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function',
      standalone: nav.standalone === true || matchMedia('(display-mode: standalone)').matches,
    };
  });

/** What each project must report, written down independently of the app's own detection code. */
const EXPECT: Record<string, { device: string; browser: string }> = {
  chromium: { device: 'Computer', browser: 'Chrome, Edge or similar' },
  firefox: { device: 'Computer', browser: 'Firefox' },
  webkit: { device: 'Computer', browser: 'Safari' },
  'Pixel 7': { device: 'Android', browser: 'Chrome, Edge or similar' },
  'iPhone 14': { device: 'iPhone or iPad', browser: 'Safari' },
};

/** The promise of the strategy table, from what the engine can do. */
function promisedPrimary(project: string, caps: Caps): 'Save' | 'Download' | 'Share / Save to Files' {
  if (project === 'iPhone 14') return caps.canSharePdf ? 'Share / Save to Files' : 'Download';
  if (project === 'Pixel 7') return 'Download';
  return caps.savePicker ? 'Save' : 'Download';
}

for (const lang of ['en', 'ar'] as const) {
  test.describe(`export check, ${lang === 'en' ? 'English' : 'Arabic'} sample`, () => {
    test('builds all four files and shows the right device and main button', async ({ app }, testInfo) => {
      const project = testInfo.project.name;
      await runCheck(app, { lang });

      for (const id of ROWS) expect(await rowStatus(app, id), `${id} row`).toBe('pass');
      // each row says how long and how big
      for (const id of ROWS) await expect(app.locator(`[data-row="${id}"]`)).toContainText(/Made in \d+\.\d s, \d+(\.\d)? (KB|MB)/);

      // the four finished files are offered
      for (const id of ['pptx', 'pdf', 'html', 'image'] as const) await expect(fileRow(app, id)).toBeVisible();

      // device panel
      const want = EXPECT[project]!;
      const caps = await readCaps(app);
      expect(await deviceValue(app, 'device'), 'device').toBe(want.device);
      expect(await deviceValue(app, 'browser'), 'browser').toBe(want.browser);
      expect(await deviceValue(app, 'installed')).toBe(caps.standalone ? 'Yes' : 'No');
      expect(await deviceValue(app, 'inApp'), 'a normal browser is not an in-app browser').toBe('No');
      expect(await deviceValue(app, 'canShare'), 'can share files').toBe(caps.canSharePdf ? 'Yes' : 'No');
      expect(await deviceValue(app, 'canSavePicker'), 'can choose where to save').toBe(caps.savePicker ? 'Yes' : 'No');
      const main = promisedPrimary(project, caps);
      expect(await deviceValue(app, 'mainButton')).toBe(main === 'Share / Save to Files' ? 'Share' : main);

      // the real result buttons: one main button per file, the one the table promises
      for (const id of ['pptx', 'pdf', 'html', 'image'] as const) {
        const p = await primaryOf(app, id);
        expect(p.label, `${id} main button`).toBe(main);
        expect(p.action).toBe(main === 'Save' ? 'save' : main === 'Download' ? 'download' : 'share');
      }
      // the web page also offers "Open web page" in More
      await fileRow(app, 'html').getByRole('button', { name: /More ways for/ }).click();
      await expect(app.getByRole('menuitem', { name: 'Open web page' })).toBeVisible();
      await app.keyboard.press('Escape');

      // the report can be made
      await app.getByRole('button', { name: 'Copy report' }).click();
      await expect(app.getByRole('status').filter({ hasText: /Report copied|Could not copy/ })).toBeVisible();
    });

    test('device panel has the seven lines in order', async ({ app }) => {
      await app.goto('/export-check');
      await expect(app.getByTestId('check-device')).toBeVisible();
      const info = await deviceInfo(app);
      expect(info.map((r) => r[0])).toEqual(['Device', 'Browser', 'Installed app', 'Browser inside another app', 'Can share files', 'Can choose where to save', 'Main button']);
    });
  });
}
