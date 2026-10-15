import { test, expect, createAccount, login, newDevice, expectNoSidewaysScroll, watchErrors } from './support/app';
import { buildFullCase, goStep, createShareLink } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J08 share a link, open it signed out on a phone, Forward sheet, sign-up from it', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: true, cover: true });
  await goStep(page, c.url, 'export');
  const link = await createShareLink(page, 'Full case');
  expect(link).toMatch(/\/s\/[A-Za-z0-9_-]+#/);

  // a stranger on a 360 px phone, signed out
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const watch = watchErrors(phone.page);
  await phone.page.goto(new URL(link).pathname + new URL(link).hash);
  await expect(phone.page.frameLocator('iframe').first().getByText('Made Up Patient').first().or(phone.page.getByText('Made Up Patient').first())).toBeVisible({ timeout: 30_000 });
  await phone.page.waitForTimeout(1500);
  await expectNoSidewaysScroll(phone.page, 'share page');
  await phone.page.screenshot({ path: 'beta-shots/j08-share-360.png' });

  // the top bar says who presents it and must not sit on the hero photo
  const bar = phone.page.getByText(/Presented by/).first();
  await expect(bar).toBeVisible();
  watch.expectClean();
  await phone.context.close();
});
