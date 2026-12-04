import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { deviceValue, primaryOf, runCheck } from './support/check';

/**
 * How a file leaves the app on different kinds of device, told to the app only through the browser's own description of itself
 * (user agent, "standalone"): the browser inside Facebook / Instagram, an Android web view, an iPhone home-screen app, plain Chrome.
 * The check page must report the device the way a person would, and offer the main button the table in features/export/deliver.ts promises.
 * It cannot prove what the real phone does after the button is pressed (share sheet, Files): see e2e/README.md.
 */

const UA = {
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0.0.38.109;]',
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0.0 (iPhone14,5; iOS 17_4)',
  androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
};

/** Can this engine share a PDF file? (Decides whether a phone's main button is Share or Download.) */
const canSharePdf = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    try {
      return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'sample.pdf', { type: 'application/pdf' })] });
    } catch {
      return false;
    }
  });

interface Case {
  name: string;
  ua: string;
  standalone?: boolean;
  device: string;
  browser: string;
  installed: 'Yes' | 'No';
  inApp: string;
  /** 'share' where a share sheet is the main button when the engine can share, else download. */
  main: 'share-or-download' | 'download';
  /** The label of the main button under each file. */
  buttonOn: { share: string; download: string };
}

const CASES: Case[] = [
  { name: 'Facebook browser on Android', ua: UA.facebookAndroid, device: 'Android', browser: 'Chrome, Edge or similar', installed: 'No', inApp: 'Facebook', main: 'share-or-download', buttonOn: { share: 'Share', download: 'Download' } },
  { name: 'Instagram browser on iPhone', ua: UA.instagramIos, device: 'iPhone or iPad', browser: 'Other', installed: 'No', inApp: 'Instagram', main: 'share-or-download', buttonOn: { share: 'Share / Save to Files', download: 'Download' } },
  { name: 'Android web view', ua: UA.androidWebView, device: 'Android', browser: 'Chrome, Edge or similar', installed: 'No', inApp: 'another app', main: 'share-or-download', buttonOn: { share: 'Share', download: 'Download' } },
  { name: 'iPhone home-screen app', ua: UA.iosSafari, standalone: true, device: 'iPhone or iPad', browser: 'Safari', installed: 'Yes', inApp: 'No', main: 'share-or-download', buttonOn: { share: 'Share / Save to Files', download: 'Download' } },
  { name: 'Chrome on Android', ua: UA.androidChrome, device: 'Android', browser: 'Chrome, Edge or similar', installed: 'No', inApp: 'No', main: 'download', buttonOn: { share: 'Download', download: 'Download' } },
];

for (const c of CASES) {
  test.describe(c.name, () => {
    test.use({ userAgent: c.ua });

    test('the check page reports this device and offers the right main button', async ({ app }) => {
      if (c.standalone) await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
      await app.goto('/export-check');
      await expect(app.getByTestId('check-device')).toBeVisible();
      expect(await deviceValue(app, 'device')).toBe(c.device);
      expect(await deviceValue(app, 'browser')).toBe(c.browser);
      expect(await deviceValue(app, 'installed')).toBe(c.installed);
      expect(await deviceValue(app, 'inApp')).toBe(c.inApp);
      const share = await canSharePdf(app);
      expect(await deviceValue(app, 'canShare')).toBe(share ? 'Yes' : 'No');
      // a browser inside another app never offers "Save as"
      if (c.inApp !== 'No') expect(await deviceValue(app, 'canSavePicker')).toBe('No');
      const main = c.main === 'download' ? 'Download' : share ? 'Share' : 'Download';
      expect(await deviceValue(app, 'mainButton')).toBe(main);
      // the in-app warning is on the page (and only there)
      const warning = app.getByRole('status').filter({ hasText: /browser inside/ });
      if (c.inApp !== 'No') await expect(warning).toContainText('Files cannot be saved here');
      else await expect(warning).toHaveCount(0);
    });
  });
}

test.describe('the buttons under the finished files', () => {
  for (const c of [CASES[0]!, CASES[3]!]) {
    test.describe(c.name, () => {
      test.use({ userAgent: c.ua });
      test(`main button follows the device (${c.name})`, async ({ app }) => {
        if (c.standalone) await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }));
        await runCheck(app);
        const share = await canSharePdf(app);
        for (const id of ['pptx', 'pdf', 'html', 'image'] as const) {
          const p = await primaryOf(app, id);
          expect(p.label, `${id} main button`).toBe(share ? c.buttonOn.share : c.buttonOn.download);
          expect(p.action).toBe(share ? 'share' : 'download');
        }
      });
    });
  }
});

/* ------------------------------------------------------------------ the real export step */

async function openExportStep(page: Page): Promise<void> {
  await page.goto('/cases');
  await page.getByRole('main').getByRole('button', { name: 'New case' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /^Orthodontics/ }).click();
  await page.waitForURL(/\/cases\/[^/]+\/photos/);
  // Navigate to the export step through the UI instead of a direct URL rewrite:
  // Firefox can abort a goto while the page is still settling from the new-case flow.
  // (The new design has no top-bar Export button: the step list's "Review & export" is the way there.)
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /Review & export/ }).first().click();
  // (the new design shows no repeated page title, and its button names what it makes, "Generate: PowerPoint": the address and that button say we are on the export step)
  await page.waitForURL(/\/cases\/[^/]+\/export/);
  await expect(page.getByRole('button', { name: /^Generate/ })).toBeVisible();
}

test.describe('the real export step', () => {
  test.describe('inside the Facebook browser', () => {
    test.use({ userAgent: UA.facebookAndroid });
    test('warns BEFORE Generate, and Generate waits until the dentist chooses to go on', async ({ app }) => {
      await openExportStep(app);
      const guard = app.getByTestId('in-app-guard');
      await expect(guard).toBeVisible();
      await expect(guard).toContainText('This is the browser inside Facebook');
      await expect(guard.getByRole('button', { name: 'Copy link' })).toBeVisible();
      const generate = app.getByRole('button', { name: /^Generate/ });
      await expect(generate).toBeDisabled();
      await guard.getByRole('button', { name: /anyway/i }).click();
      await expect(generate).toBeEnabled();
    });
  });

  test.describe('in a normal browser', () => {
    test.use({ userAgent: UA.androidChrome });
    test('shows no warning and Generate is ready', async ({ app }) => {
      await openExportStep(app);
      await expect(app.getByTestId('in-app-guard')).toHaveCount(0);
      await expect(app.getByRole('button', { name: /^Generate/ })).toBeEnabled();
    });
  });
});
