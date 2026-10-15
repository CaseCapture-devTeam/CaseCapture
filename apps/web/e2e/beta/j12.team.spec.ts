import { test, expect, expectNoSidewaysScroll, createAccount, login, newDevice, newUser, setFeature, watchErrors } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J12 team case: invite a colleague by link, he joins, ticks his step, the lead sees it', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(300_000);
  await setFeature(request, 'teams', true);
  const watch = watchErrors(page);
  await login(page, await createAccount(request, undefined));
  const c = await buildFullCase(page, { tick: false });
  await goStep(page, c.url, 'track');

  // the lead shares the case and makes an invite link for a colleague who owns the "In progress" stage
  await page.getByRole('button', { name: /Share with colleagues/ }).first().click();
  const d = page.getByRole('dialog');
  const agree = d.getByText('My patient agreed to share these photos with colleagues');
  await agree.waitFor({ timeout: 6000 }).then(() => agree.click()).catch(() => undefined);
  await d.getByRole('button', { name: 'Share this case with colleagues' }).click();
  await expect(d.getByText('Team on this case')).toBeVisible({ timeout: 60_000 });
  await d.getByRole('button', { name: 'Not on CaseCapture yet? Send a link' }).click();
  await d.getByText('In progress', { exact: true }).first().click();
  await d.getByRole('button', { name: 'Create invite link' }).click();
  const findLink = () => d.locator('input, a').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLAnchorElement).href || '').find((v) => v.includes('/j/')) ?? null);
  await expect.poll(findLink, { timeout: 60_000 }).not.toBeNull();
  const invite = (await findLink())!;
  await page.screenshot({ path: 'beta-shots/j12-lead.png' });
  const u = newUser('j12b');
  const b = await newDevice(browser);
  await b.page.goto(new URL(invite).pathname + new URL(invite).hash);
  await b.page.getByRole('link', { name: 'Create your free account to open it' }).click();
  await b.page.locator('input[name="name"]').fill(u.name);
  await b.page.locator('input[name="phone"]').fill(u.phone);
  await b.page.locator('input[name="email"]').fill(u.email);
  await b.page.locator('input[name="password"]').fill(u.password);
  await b.page.locator('form input[type="checkbox"]').check();
  await b.page.locator('form button[type="submit"]').click();
  // he lands on the shared case, with the photos, led by the lead dentist, and his own stage
  await expect(b.page).toHaveURL(/cases.shared/, { timeout: 60_000 });
  await expect(b.page.getByText('Your part: the In progress stage')).toBeVisible({ timeout: 30_000 });
  await expect(b.page.getByText('8 photos').first()).toBeVisible();
  await expect(b.page.getByText('Tooth movement: 11').first()).toBeVisible();
  await expectNoSidewaysScroll(b.page, 'shared case');

  // (the 30-second welcome tour comes first; the one-time practice questions wait for his next Home)
  const skip = b.page.getByRole('dialog').getByRole('button', { name: 'Skip', exact: true });
  await skip.waitFor({ timeout: 8000 }).then(() => skip.click()).catch(() => undefined);
  // the practice questions wait for his next Home: nothing else may cover the case now
  await expect(b.page.getByRole('dialog')).toHaveCount(0);

  // he ticks his step
  await b.page.getByRole('button', { name: 'Mark done' }).first().click();
  await expect(b.page.getByText(/1 of 1 steps/).first()).toBeVisible({ timeout: 30_000 });

  // the lead sees the tick (his own case catches up: the page reloads from the team copy)
  await page.keyboard.press('Escape');
  await expect(async () => {
    await goStep(page, c.url, 'track');
    await expect(page.getByText('1 of 1 steps').first()).toBeVisible({ timeout: 8000 });
  }).toPass({ timeout: 120_000, intervals: [5000] });
  await b.context.close();
  watch.expectClean();
});
