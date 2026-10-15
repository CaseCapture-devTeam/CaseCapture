import { test, expect, createAccount, login, newDevice, newUser, expectNoSidewaysScroll, watchErrors } from './support/app';
import { buildFullCase, goStep, createShareLink } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J08 share a link, open it signed out on a phone, Forward sheet, sign-up from it', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: true, hero: true });
  await goStep(page, c.url, 'export');
  const link = await createShareLink(page, 'Full case');
  expect(link).toMatch(/\/s\/[A-Za-z0-9_-]+#/);

  // a stranger on a 360 px phone, signed out
  const phone = await newDevice(browser, { viewport: { width: 360, height: 600 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const watch = watchErrors(phone.page);
  await phone.page.goto(new URL(link).pathname + new URL(link).hash);
  const frame = phone.page.frameLocator('iframe').first();
  await expect(frame.getByText('Crowded front teeth').first()).toBeVisible({ timeout: 30_000 });
  await phone.page.waitForTimeout(1500);
  await expectNoSidewaysScroll(phone.page, 'share page');
  await phone.page.screenshot({ path: 'beta-shots/j08-share-360.png' });

  // inside the case page: "Presented by" does not sit over the cover photo, and the round dots do not touch the content (360 px)
  const geo = await frame.locator('body').evaluate(() => {
    const r = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
    const pres = r(document.querySelector('.presenter'));
    const photo = r(document.querySelector('.hero-img img'));
    const nav = r(document.querySelector('.nav'));
    const content = [...document.querySelectorAll('.sec img, .sec h1, .sec h2, .sec .cc, .sec p')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0 && b.top < innerHeight && b.bottom > 0);
    const sec = document.querySelector('.sec');
    return { secTop: sec ? parseFloat(getComputedStyle(sec).paddingTop) : 0, presBottom: pres?.bottom ?? 0, photoTop: photo?.top ?? 9999, navLeft: nav?.left ?? 9999, contentRight: Math.max(0, ...content.map((b) => b.right)) };
  });
  expect(geo.secTop, `the first section starts ${geo.secTop}px down, but the top row ends at ${geo.presBottom}px: its content would run under "Presented by"`).toBeGreaterThanOrEqual(geo.presBottom);
  expect(geo.photoTop, `presenter (bottom ${geo.presBottom}) over the cover photo (top ${geo.photoTop})`).toBeGreaterThanOrEqual(geo.presBottom);
  expect(geo.contentRight, `content right edge ${geo.contentRight} runs under the round dots at ${geo.navLeft}`).toBeLessThanOrEqual(geo.navLeft);

  // Forward: the sheet opens with the message and the ways to send
  await phone.page.getByRole('button', { name: 'Forward' }).click();
  const sheet = phone.page.getByRole('dialog');
  await expect(sheet.getByText('Send this case to a colleague')).toBeVisible();
  await expect(sheet.getByText('Send on WhatsApp')).toBeVisible();
  await expectNoSidewaysScroll(phone.page, 'forward sheet');
  await phone.page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // sign-up from the shared page
  await phone.page.locator('[data-share-cta]').click();
  await expect(phone.page).toHaveURL(/\/register\?.*src=share/);
  const u = newUser('j08');
  await phone.page.locator('input[name="name"]').fill(u.name);
  await phone.page.locator('input[name="phone"]').fill(u.phone);
  await phone.page.locator('input[name="email"]').fill(u.email);
  await phone.page.locator('input[name="password"]').fill(u.password);
  await phone.page.locator('form input[type="checkbox"]').check();
  await phone.page.locator('form button[type="submit"]').click();
  await expect(phone.page).toHaveURL(/how-it-works|\/$/, { timeout: 30_000 });
  watch.expectClean();
  await phone.context.close();
});
