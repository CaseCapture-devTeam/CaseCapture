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

/** On the Diagnose step: record "Malposition" on tooth 11 through the tooth pop-up. */
export async function recordFinding(page: Page, tooth = '11', finding = 'Malposition'): Promise<void> {
  const t = page.locator(`g[data-fdi="${tooth}"]`).first();
  await t.scrollIntoViewIfNeeded();
  await t.click();
  const d = page.getByRole('dialog');
  await d.getByText(finding, { exact: true }).first().click();
  await d.getByRole('button', { name: 'Done' }).click();
  await d.waitFor({ state: 'hidden' });
}

/** On the Plan step: choose the suggested treatment for the first problem (it writes its plan line and its step by itself). */
export async function chooseSuggestedTreatment(page: Page, treatment = 'Tooth movement'): Promise<void> {
  await page.getByRole('button', { name: 'Choose a treatment' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByRole('button', { name: new RegExp(treatment) }).first().click();
  await d.getByRole('button', { name: 'Done' }).click();
  await d.waitFor({ state: 'hidden' });
}

/** The address of one step of the open case. */
export const stepUrl = (caseUrl: string, step: string): string => caseUrl.replace(/\/[a-z]+$/, `/${step}`);

/**
 * Open another step of the case by address. The editor saves 0.6 s after the last edit (and on "pagehide"), so wait that long first:
 * a test that reloads the same instant would be testing the browser's page-close timing, not the app.
 */
export async function goStep(page: Page, caseUrl: string, step: string): Promise<void> {
  await page.waitForTimeout(900);
  await page.goto(stepUrl(caseUrl, step));
}

export interface BuiltCase {
  url: string;
  patient: string;
}

/**
 * A complete made-up case for the export, share, video and portfolio journeys: eight sorted photos, a patient, a finding on tooth 11, its
 * treatment (so a step exists), and the step ticked. The dentist is already signed in.
 */
export async function buildFullCase(page: Page, opts: { patient?: string; tick?: boolean; cover?: boolean; hero?: boolean } = {}): Promise<BuiltCase> {
  const { photoFile } = await import('./photos');
  const patient = opts.patient ?? 'Made Up Patient';
  const url = await startCase(page, 'Orthodontics');
  const names = ['front.png', 'right.png', 'left.png', 'upper-occlusal.png', 'opg.png', 'ceph.png', 'profile.png', 'after-final.png'];
  await page.locator('input[type=file][multiple]').first().setInputFiles(names.map((n, i) => photoFile(n, i * 40, !!opts.hero && i === 0)));
  await page.locator('main img').nth(7).waitFor({ timeout: 30_000 });
  if (opts.cover) {
    // the face photo becomes the cover (hero) photo of the case
    const group = page.getByRole('heading', { name: /^Extraoral/ }).locator('xpath=ancestor::*[.//select][1]');
    await group.locator('select').first().selectOption({ label: 'Cover / profile photo' });
    await page.waitForTimeout(600);
  }
  await goStep(page, url, 'patient');
  await page.locator('#p-name').fill(patient);
  await page.locator('#p-age').fill('14');
  await page.locator('#p-cc').fill('Crowded front teeth');
  if (opts.hero) {
    // the photo beside the patient's name: the first photo offered
    await page.getByRole('button', { name: 'Add a photo beside the name' }).click();
    const picker = page.getByRole('dialog');
    await picker.locator('img').first().click();
    const use = picker.getByRole('button', { name: /^(Use|Done|Add|Select|Save)/ }).last();
    if (await use.isVisible().catch(() => false)) await use.click();
    await picker.waitFor({ state: 'hidden' });
  }
  await goStep(page, url, 'diagnose');
  await recordFinding(page, '11', 'Malposition');
  await goStep(page, url, 'plan');
  await chooseSuggestedTreatment(page, 'Tooth movement');
  if (opts.tick) {
    await goStep(page, url, 'track');
    await page.getByRole('button', { name: /^Mark done/ }).first().click();
  }
  await page.waitForTimeout(900);
  return { url, patient };
}

/** On the Export step of a built case: make the files (PowerPoint only is enough) and open the "Share a link" dialog, create the link, return it. */
export async function createShareLink(page: Page, what: 'Highlights' | 'Full case' = 'Full case'): Promise<string> {
  const generate = page.getByRole('button', { name: /^Generate/ });
  await generate.click();
  await page.getByText('Your files are ready').waitFor({ timeout: 120_000 });
  await page.getByTestId('share-link-button').click();
  const d = page.getByRole('dialog');
  await d.getByText(what, { exact: true }).click();
  // the patient-agreed tick is asked when a face picture is on the page
  const agree = d.getByText('My patient agreed');
  await agree.waitFor({ timeout: 6000 }).then(() => agree.click()).catch(() => undefined);
  await d.getByRole('button', { name: 'Create link' }).click();
  const input = d.locator('input:not([type=radio]):not([type=checkbox])').first();
  await input.waitFor({ timeout: 30_000 });
  const link = await input.inputValue();
  await d.getByRole('button', { name: 'Done' }).click();
  return link;
}
