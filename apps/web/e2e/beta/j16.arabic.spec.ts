import { test, expect, createAccount, login, newDevice, expectNoSidewaysScroll, watchErrors } from './support/app';
import { startCase, settleFirstRun, goStep } from './support/flows';
import { photoFile } from './support/photos';
import { NO_BLOBS } from './support/skips';

/** Text that looks like a translation key that was not found ("auth.register.title"): it would show to a dentist as code. */
async function expectNoKeyLeaks(page: import('@playwright/test').Page, where: string) {
  const text = await page.locator('body').innerText();
  const leaks = text.match(/\b(?:[a-z][A-Za-z]+\.){1,3}[a-z][A-Za-z]+\b/g)?.filter((w) => !/^\d|\.(com|net|org|test|pro|app|io)\b|^e\.g|^i\.e|^www\./.test(w) && !/^[a-z]+\.(png|jpg|jpeg|pdf|pptx|html|mp4)$/.test(w)) ?? [];
  expect(leaks, `${where}: text that looks like a missing translation`).toEqual([]);
}

test('J16 Arabic on a 360 px phone: sign-up, Home, the case steps, export', async ({ browser, request, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.context.addInitScript(() => {
    try {
      localStorage.setItem('cc.lang', 'ar');
    } catch {
      /* private window */
    }
  });
  const page = phone.page;
  const watch = watchErrors(page);

  // the sign-up page is right to left
  await page.goto('/register');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoSidewaysScroll(page, 'register (ar)');
  await expectNoKeyLeaks(page, 'register (ar)');

  const user = await createAccount(request);
  await login(page, user);
  await settleFirstRun(page);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expectNoSidewaysScroll(page, 'home (ar)');
  await expectNoKeyLeaks(page, 'home (ar)');

  // a case: every step opens, nothing runs off the screen, no missing translations
  await page.getByRole('button', { name: 'حالة جديدة' }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(/تقويم الأسنان|Orthodontics/).first().click();
  await page.waitForURL(/\/cases\/[a-z0-9]{12}\/photos/);
  const url = page.url();
  await page.locator('input[type=file][multiple]').first().setInputFiles(['front.png', 'opg.png', 'after-final.png'].map((n, i) => photoFile(n, i * 60)));
  await page.locator('main img').nth(2).waitFor({ timeout: 30_000 });
  for (const step of ['photos', 'patient', 'diagnose', 'plan', 'track', 'notes', 'export']) {
    await goStep(page, url, step);
    await page.waitForTimeout(1200);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expectNoSidewaysScroll(page, `${step} (ar)`);
    await expectNoKeyLeaks(page, `${step} (ar)`);
  }
  void startCase;
  watch.expectClean();
  await phone.context.close();
});
