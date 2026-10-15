import { test, expect, createAccount, login, newDevice, expectNoSidewaysScroll, watchErrors } from './support/app';
import { seedExports } from './support/db';
import { buildFullCase } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J14 public portfolio: unlock, add a finished case with consent, open the public page', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  const watch = watchErrors(page);
  const u = await createAccount(request);
  await login(page, u);

  // locked until 10 finished cases: the screen says how far he is (seeded: 3 of 10)
  await seedExports(u.email, 3);
  await page.goto('/portfolio');
  await expect(page.getByText(/3 of 10|3\/10/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Create my page' })).toHaveCount(0);

  // unlocked at 10 (seeded: 7 more); a finished case with a before and an after picture
  await seedExports(u.email, 7);
  const c = await buildFullCase(page, { tick: true });
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await page.waitForTimeout(1200);
  await page.goto('/portfolio');
  await page.getByRole('button', { name: 'Create my page' }).click();
  await expect(page.getByText('Not published')).toBeVisible({ timeout: 30_000 });
  const link = await page.getByText(/\/dr\/[a-z0-9-]+/).first().innerText();
  await page.getByRole('button', { name: 'Add cases' }).click();
  const d = page.getByRole('dialog');
  await expect(d.getByText('Orthodontics')).toBeVisible();
  await d.getByText('Orthodontics').first().click();
  // adding it asks for the patient's agreement to show it in public (and nothing is added without the tick)
  await d.getByRole('button', { name: /^Add 1 case/ }).click();
  const consent = page.getByRole('dialog').getByText(/agreed/i).first();
  await expect(consent).toBeVisible({ timeout: 15_000 });
  const publish = page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true });
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Review before you publish' })).toBeVisible();
  // no tick, no publish: the button waits for the patient's agreement
  await expect(publish).toBeDisabled();
  await consent.click();
  await publish.click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 60_000 });
  // the page goes live with its first case (it was a draft until then)
  await expect(page.getByTestId('portfolio-status')).toHaveText('Published', { timeout: 30_000 });

  // a stranger opens the public page on a phone
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const pubErrors = watchErrors(phone.page);
  await phone.page.goto(new URL(link.startsWith('http') ? link : `http://127.0.0.1:5392${link}`).pathname);
  await expect(phone.page.getByText(u.name.replace(/^Dr /, '')).first().or(phone.page.getByText(u.name).first())).toBeVisible({ timeout: 30_000 });
  await expect(phone.page.getByText(/Orthodontics/).first()).toBeVisible();
  await expect(phone.page.getByText('Made Up Patient')).toHaveCount(0);
  await expectNoSidewaysScroll(phone.page, 'public portfolio');
  pubErrors.expectClean();
  void c;
  watch.expectClean();
  await phone.context.close();
});
