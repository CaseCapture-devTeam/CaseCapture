import { expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export type RowId = 'pptx' | 'pdf' | 'html' | 'story';
export type FileId = 'pptx' | 'pdf' | 'html' | 'image';
export const ROWS: RowId[] = ['pptx', 'pdf', 'html', 'story'];

/** Open /export-check (optionally with a ?motion=... look), pick the sample language and press "Run check". */
export async function runCheck(page: Page, opts: { lang?: 'en' | 'ar'; query?: string } = {}): Promise<void> {
  const openCheckPage = async () => {
    await page.goto(`/export-check${opts.query ? `?${opts.query}` : ''}`);
    await expect(page.getByTestId('export-check')).toBeVisible();
  };
  // the shared web-page pack calls this from a `beforeAll`, which Playwright never retries: give the
  // page's first paint one more chance there, and only there, before the usual wait applies again
  try {
    await openCheckPage();
  } catch {
    await openCheckPage();
  }
  const runButton = page.getByRole('button', { name: 'Run check' });
  await expect(runButton).toBeVisible();
  if (opts.lang === 'ar') {
    const ar = page.getByRole('radio', { name: 'العربية' });
    await ar.click();
    await expect(ar).toBeChecked();
  }
  await runButton.click();
  // Under load the rows can take a moment to render; wait for the list first, then for each row to finish.
  await expect(page.getByTestId('check-rows')).toBeVisible({ timeout: 60_000 });
  // every row leaves "waiting / working": it either passed or failed
  for (const id of ROWS) {
    await expect(page.locator(`[data-row="${id}"]`)).toHaveAttribute('data-status', /^(pass|fail)$/, { timeout: 150_000 });
  }
}

export const rowStatus = (page: Page, id: RowId): Promise<string | null> => page.locator(`[data-row="${id}"]`).getAttribute('data-status');

/** The "This device" panel as label -> value, in the order the page shows it. */
export async function deviceInfo(page: Page): Promise<string[][]> {
  return page.getByTestId('check-device').locator('> div').evaluateAll((rows) => rows.map((r) => [r.querySelector('dt')?.textContent ?? '', r.querySelector('dd')?.textContent ?? '']));
}
export const DEVICE = { device: 0, browser: 1, installed: 2, inApp: 3, canShare: 4, canSavePicker: 5, mainButton: 6 } as const;
export async function deviceValue(page: Page, key: keyof typeof DEVICE): Promise<string> {
  return (await deviceInfo(page))[DEVICE[key]]![1]!;
}

export const fileRow = (page: Page, id: FileId): Locator => page.locator(`[data-file="${id}"]`);

/** The main button of a finished file and the action the strategy table gave it (save / share / download). */
export async function primaryOf(page: Page, id: FileId): Promise<{ action: string; label: string }> {
  const b = fileRow(page, id).locator('[data-primary-action]');
  return { action: (await b.getAttribute('data-primary-action')) ?? '', label: ((await b.textContent()) ?? '').trim() };
}

/**
 * Take a finished file out of the page the way a person does: press its Download (the main button when that is Download, else
 * More, then Download) and catch the browser download. Returns the path of the saved copy.
 */
export async function downloadFile(page: Page, id: FileId, saveTo: string): Promise<string> {
  const row = fileRow(page, id);
  await expect(row).toBeVisible();
  const primary = row.locator('[data-primary-action]');
  const waiting = page.waitForEvent('download', { timeout: 30_000 });
  if ((await primary.getAttribute('data-primary-action')) === 'download') {
    await primary.click();
  } else {
    await row.getByRole('button', { name: /More ways for/ }).click();
    await page.getByRole('menuitem', { name: 'Download' }).click();
  }
  const dl = await waiting;
  mkdirSync(dirname(saveTo), { recursive: true });
  await dl.saveAs(saveTo);
  expect(statSync(saveTo).size, `the downloaded ${id} file is not empty`).toBeGreaterThan(500);
  return saveTo;
}
