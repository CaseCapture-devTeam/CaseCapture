import { test, expect, createAccount, login, newDevice, expectNoSidewaysScroll, watchErrors } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J09 patient page: create it, open it as the patient on a phone, update it after a tick', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: false, hero: false });
  await goStep(page, c.url, 'track');

  // create the page: the patient-agreed tick (photos are on it), then the link
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d = page.getByRole('dialog');
  await expect(d.getByText("Your patient's page").first()).toBeVisible();
  await d.getByText('My patient agreed').click();
  await d.getByRole('button', { name: "Create the patient's page" }).click();
  const findLink = async () => (await d.locator('input, a').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLAnchorElement).href || '').find((v) => v.includes('/p/') && v.includes('#')) ?? null));
  await expect.poll(findLink, { timeout: 60_000 }).not.toBeNull();
  const link = (await findLink())!;
  await d.getByRole('button', { name: /^(Done|Close)/ }).first().click().catch(() => page.keyboard.press('Escape'));

  // the patient, on a phone, signed out
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const watch = watchErrors(phone.page);
  const pp = phone.page.frameLocator('iframe').first();
  const path = new URL(link).pathname + new URL(link).hash;
  await phone.page.goto(path);
  await expect(pp.getByText('Your treatment journey')).toBeVisible({ timeout: 30_000 });
  await expectNoSidewaysScroll(phone.page, 'patient page');
  await expect(pp.getByText('0 of 1')).toBeVisible();
  await expect(pp.getByText('Malposition').first()).toBeAttached();
  // the patient can switch the page to Arabic: it turns right to left
  await pp.getByText('العربية', { exact: true }).click();
  await expect(pp.locator('[dir=rtl]').first()).toBeAttached();
  await pp.getByText('English', { exact: true }).click();
  await expect(pp.getByText('Your treatment journey')).toBeVisible();
  await phone.page.screenshot({ path: 'beta-shots/j09-patient-before.png' });

  // the dentist ticks the step and updates the page: the link stays the same
  await goStep(page, c.url, 'track');
  await page.getByRole('button', { name: /^Mark done/ }).first().click();
  // the last step is done: the app offers to mark the case completed
  await page.getByRole('button', { name: 'Not yet' }).click();
  // the "Update the patient's page?" bar keeps its words readable (they were squeezed to one word per line next to the three buttons)
  const barText = await page.getByTestId('pp-bar').locator('p').boundingBox();
  expect(barText?.width ?? 0, 'the words of the update bar are not squeezed').toBeGreaterThan(200);
  await page.screenshot({ path: 'beta-shots/j09-nudge.png' });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d2 = page.getByRole('dialog');
  const update = d2.getByRole('button', { name: /^Update/ }).first();
  await expect(update).toBeVisible({ timeout: 20_000 });
  const agree = d2.getByText('My patient agreed');
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await update.click();
  await expect(d2.getByText(/updated|Updated|just now/).first()).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Escape');

  // the page the patient opens is the new one (the link is the same): it may take a moment to be stored
  await expect(async () => {
    await phone.page.reload();
    await expect(pp.getByText('1 of 1')).toBeVisible({ timeout: 8000 });
  }).toPass({ timeout: 90_000, intervals: [3000] });
  await phone.page.screenshot({ path: 'beta-shots/j09-patient-after.png' });
  watch.expectClean();
  await phone.context.close();
});
