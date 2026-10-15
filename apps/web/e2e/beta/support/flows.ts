import type { Page } from '@playwright/test';

/**
 * A just-signed-up dentist first meets the "How it works" story and then the one-time practice questions on Home. Close both (the
 * questions arrive a moment after Home, once the account's preferences have loaded, so this waits for them).
 */
export async function settleFirstRun(page: Page): Promise<void> {
  await page.goto('/');
  const skip = page.getByRole('button', { name: 'Skip', exact: true });
  await skip.waitFor({ timeout: 8000 }).then(() => skip.click()).catch(() => undefined);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Tell us about your practice' });
  await dialog.waitFor({ timeout: 8000 }).then(() => dialog.getByRole('button', { name: 'Not now' }).click()).catch(() => undefined);
  await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
  // the phone-notification and Google Drive offers that may follow cannot show here (no push, no Drive); close any dialog still open
  for (let i = 0; i < 3; i++) {
    const open = page.getByRole('dialog');
    if (!(await open.isVisible().catch(() => false))) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
}

/** From Home: "New case" -> pick a specialty -> the new case opens on its Photos step. Returns the case address. */
export async function startCase(page: Page, specialty: string): Promise<string> {
  await settleFirstRun(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New case' }).first().click();
  await page.getByRole('dialog').getByText(specialty, { exact: true }).click();
  await page.waitForURL(/\/cases\/[a-z0-9]{12}\/photos/);
  return page.url();
}
