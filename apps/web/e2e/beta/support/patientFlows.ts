import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expect } from './app';
import { chooseSuggestedTreatment, goStep, recordFinding, settleFirstRun } from './flows';
import { localSql } from './db';

/** The pieces the patient-engine journeys share: a dentist on Pro, a case with one finished step, the patient-page dialog and a patient's phone. Made-up people only. */

const DAY = 86_400_000;

/** Give a throw-away dentist the Pro plan, straight in the local database. */
export async function makePro(email: string): Promise<string> {
  const user = await localSql('select id from users where email = ?', [email.toLowerCase()]);
  const userId = String(user.rows[0]!.id);
  const plan = await localSql("select id from plans where code = 'pro'");
  const now = Date.now();
  await localSql("insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, source) values (?, ?, ?, 'monthly', 'active', ?, ?, 0, 'admin')", [randomUUID(), userId, String(plan.rows[0]!.id), now - DAY, now + 29 * DAY]);
  return userId;
}

/** The dentist's account lock (what a patient's answer is locked with) is made right after the sign-in: wait for it before the app is moved away from. */
export async function waitAccountLock(email: string): Promise<string> {
  const id = String((await localSql('select id from users where email = ?', [email.toLowerCase()])).rows[0]!.id);
  await expect.poll(async () => Number((await localSql('select count(*) as n from team_account_keys where user_id = ?', [id])).rows[0]!.n), { timeout: 60_000, message: 'the account lock was made' }).toBe(1);
  return id;
}

/** From Home: "New case" -> Orthodontics -> (from the second case on, the app offers a similar one: start blank) -> the new case opens on its Photos step. */
async function startBlankCase(page: Page): Promise<string> {
  await settleFirstRun(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New case' }).first().click();
  await page.getByRole('dialog').getByText('Orthodontics', { exact: true }).click();
  const blank = page.getByRole('button', { name: 'Start blank' });
  await blank.waitFor({ timeout: 5000 }).then(() => blank.click()).catch(() => undefined);
  await page.waitForURL(/\/cases\/[a-z0-9]{12}\/photos/);
  return page.url();
}

/**
 * A case with a patient and ONE step. `finish: true` ticks it (the treatment is finished: the patient's page shows the celebration and, on a case that uses the engine, the review buttons); otherwise a second
 * step is added first so the treatment is not finished (a visit is recorded and a rating is asked for).
 */
export async function simpleCase(page: Page, patient: string, o: { finish?: boolean } = {}): Promise<string> {
  const url = await startBlankCase(page);
  await goStep(page, url, 'patient');
  await page.locator('#p-name').fill(patient);
  await page.locator('#p-age').fill('31');
  await goStep(page, url, 'diagnose');
  await recordFinding(page, '11', 'Malposition');
  await goStep(page, url, 'plan');
  await chooseSuggestedTreatment(page, 'Tooth movement');
  await goStep(page, url, 'track');
  if (!o.finish) await page.getByRole('button', { name: /^\+?\s*Bond upper$/ }).first().click();
  await page.getByRole('button', { name: /^Not done yet\. Tap to mark done · Tooth movement: 11/ }).first().click();
  if (o.finish) {
    // the offer "mark the case completed?" follows the last tick
    const b = page.getByRole('button', { name: 'Not yet' });
    await b.waitFor({ timeout: 4000 }).then(() => b.click()).catch(() => undefined);
    await expect(page.getByText('1 of 1 steps').first()).toBeVisible();
  } else {
    await expect(page.getByText('1 of 2 steps').first()).toBeVisible();
  }
  return url;
}

/** Open the patient-page dialog of the open case; make the page (first time) or update it (afterwards). Returns the patient's link. */
export async function pageDialog(page: Page, o: { create?: boolean } = {}): Promise<string> {
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d = page.getByRole('dialog');
  await expect(d.getByText("Your patient's page").first()).toBeVisible();
  const agree = d.getByText('My patient agreed');
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await d.getByRole('button', { name: o.create ? "Create the patient's page" : /^Update/ }).first().click();
  const findLink = async () => (await d.locator('input, a').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLAnchorElement).href || '').find((v) => v.includes('/p/') && v.includes('#')) ?? null));
  await expect.poll(findLink, { timeout: 90_000 }).not.toBeNull();
  const link = (await findLink())!;
  await expect(d.getByTestId('pp-done')).toBeVisible({ timeout: 90_000 });
  await page.keyboard.press('Escape');
  await d.waitFor({ state: 'hidden' }).catch(() => undefined);
  return link;
}

/** Reload the patient's page until a card text shows (the page may take a moment to be stored). */
export async function patientSees(phone: Page, matcher: (frame: ReturnType<Page['frameLocator']>) => Locator, link: string): Promise<void> {
  await expect(async () => {
    const path = new URL(link).pathname + new URL(link).hash;
    if (phone.url().endsWith(path)) await phone.reload();
    else await phone.goto(path);
    await expect(matcher(phone.frameLocator('iframe').first())).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [2500] });
}

/** How many of this dentist's patient pages used the engine (the server's own mark). */
export async function enginePages(userId: string): Promise<number> {
  return Number((await localSql('select count(*) as n from patient_pages where user_id = ? and engine_at is not null', [userId])).rows[0]!.n);
}
