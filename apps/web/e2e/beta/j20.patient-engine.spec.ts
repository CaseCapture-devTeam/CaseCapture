import type { APIRequestContext } from '@playwright/test';
import { test, expect, createAccount, login, newDevice, ownerApi, watchErrors, fakeIp, expectNoSidewaysScroll, type TestUser } from './support/app';
import { goStep, settleFirstRun } from './support/flows';
import { localSql, seedExports } from './support/db';
import { NO_BLOBS } from './support/skips';
import { findSqueezeViolations, formatSqueeze, type SqueezeResult } from './support/squeeze';
import { enginePages, makePro, pageDialog, patientSees, simpleCase, waitAccountLock } from './support/patientFlows';

/**
 * J20 The patient engine is free for 3 cases and Pro after that, END TO END on the real local stack (server + database + built web app), with made-up people only.
 *
 * A dentist on the free trial makes FIVE patient pages. The first three use the engine (reminders, check-ins, phone notifications, the Google review buttons): the patient's phone shows them. The fourth and the
 * fifth are locked: their pages carry no phone-notification card and no review buttons, the dentist's screens show a calm lock with the number of free cases used, what Pro would do and Upgrade, the server
 * answers 402 `patient_engine_locked`, and a patient can STILL rate (the private rating is never blocked). Every place is looked at: the slim Home row (meter, warning chip), the menu line "Patient feedback" (desktop
 * rail and phone menu), the three chips on the feedback page, the portfolio badge progress, Settings -> Patient reminders, the case's patient-page window. Then the owner raises the number (the 4th case opens),
 * the dentist upgrades to Pro (the 5th opens, the lock is gone, the server stops refusing). English and Arabic, phone width, no sideways scroll.
 */

const NAMES = ['Aliyah Abdelmalek', 'Bassem Baraka', 'Carla Cassis', 'Dina Darwish', 'Emad Elsayed'];
const LOW = 'I waited too long in the corridor';
const GOOGLE = 'https://g.page/r/made-up-clinic/review';

async function dentistApi(request: APIRequestContext, user: TestUser) {
  const ip = fakeIp();
  const res = await request.post('/v1/auth/login', { data: { identifier: user.email, password: user.password }, headers: { 'x-forwarded-for': ip } });
  const { accessToken } = (await res.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}`, 'x-forwarded-for': ip };
  return {
    get: (path: string) => request.get(`/v1${path}`, { headers }),
    post: (path: string, data?: unknown) => request.post(`/v1${path}`, { headers, ...(data === undefined ? {} : { data }) }),
  };
}

test('J20 patient engine: 3 free cases, then locked; the owner and Pro open it; the server agrees', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(1_500_000);
  const user = await createAccount(request);
  const watch = watchErrors(page, [/TensorFlow Lite XNNPACK/, /ERR_NETWORK_CHANGED/]);
  await login(page, user);
  const userId = await waitAccountLock(user.email);
  const owner = await ownerApi(request);
  expect(((await owner.get('/admin/settings')) as { rules: { patientEngineFree: number } }).rules.patientEngineFree).toBe(3);

  // ---------------------------------------------------------------- Settings -> Patient reminders: a free case is left, the review box is open
  await settleFirstRun(page);
  await page.goto('/settings/reminders');
  await expect(page.getByTestId('reminders-meter')).toContainText('Free: 0 of 3 cases', { timeout: 30_000 });
  await expect(page.getByTestId('reminders-lock')).toHaveCount(0);
  await expect(page.locator('#reminders-review')).toBeEditable();
  await page.locator('#reminders-review').fill(GOOGLE);
  await page.locator('#reminders-review').blur();
  await page.waitForTimeout(1500);

  // ---------------------------------------------------------------- five patient pages: three finished cases use the engine, then a finished one and an unfinished one are locked
  const links: string[] = [];
  const urls: string[] = [];
  for (let i = 0; i < 5; i++) {
    urls.push(await simpleCase(page, NAMES[i]!, { finish: i < 4 }));
    if (i === 3) {
      // the 4th case, BEFORE its page is made: the window says there is no free case left, with what Pro would do and Upgrade
      await page.getByRole('button', { name: /Patient page/ }).first().click();
      const d = page.getByRole('dialog');
      const lock = d.getByTestId('pp-engine-lock');
      await expect(lock).toBeVisible({ timeout: 30_000 });
      await expect(lock).toContainText('Your 3 free cases are used');
      await expect(lock.getByTestId('pp-engine-lock-upgrade')).toHaveAttribute('href', '/subscription');
      await page.keyboard.press('Escape');
      await d.waitFor({ state: 'hidden' });
    }
    links.push(await pageDialog(page, { create: true }));
    expect(await enginePages(userId), `engine pages after case ${i + 1}`).toBe(Math.min(i + 1, 3));
  }
  const pageIds = (await localSql('select id, engine_at from patient_pages where user_id = ? order by created_at', [userId])).rows;
  expect(pageIds).toHaveLength(5);
  expect(pageIds.map((r) => r.engine_at !== null)).toEqual([true, true, true, false, false]);

  // ---------------------------------------------------------------- the patient's phone: pages 1-3 carry the engine, 4 and 5 do not
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.context.route(/(g\.page|facebook\.com)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>made-up review page</p>' }));
  const watchPhone = watchErrors(phone.page);
  const frame = () => phone.page.frameLocator('iframe').first();
  for (const i of [0, 1, 2]) {
    await patientSees(phone.page, (f) => f.getByText(/Congratulations/), links[i]!);
    await expect(frame().getByText('Share your experience'), `page ${i + 1} review buttons`).toHaveCount(1);
    await expect(frame().getByRole('link', { name: 'Review on Google' })).toHaveCount(1);
    await expect(frame().locator('.L-en [data-cc="notify"]'), `page ${i + 1} phone notifications`).toHaveCount(1);
  }
  await patientSees(phone.page, (f) => f.getByText(/Congratulations/), links[3]!);
  await expect(frame().getByText('Share your experience')).toHaveCount(0);
  await expect(frame().getByRole('link', { name: /Review on/ })).toHaveCount(0);
  await expect(frame().locator('.L-en [data-cc="notify"]')).toHaveCount(0);
  expect(await frame().locator('body').innerHTML()).not.toMatch(/review_google|review_facebook|g\.page/);
  await phone.page.screenshot({ path: 'beta-shots/j20-patient-locked-case.png' });

  // the fifth patient can STILL rate: the private rating is never part of the limit
  await patientSees(phone.page, (f) => f.getByRole('button', { name: '2 of 5 stars' }), links[4]!);
  await expect(frame().locator('.L-en [data-cc="notify"]')).toHaveCount(0);
  await frame().getByRole('button', { name: '2 of 5 stars' }).click();
  await frame().locator('.L-en [data-cc="rate"] [data-p="low"] textarea').fill(LOW);
  await frame().getByRole('button', { name: 'Send privately' }).click();
  await expect(frame().getByText('The clinic will read your note')).toBeVisible({ timeout: 20_000 });

  // ---------------------------------------------------------------- the server: refuses beyond the free cases, with a clear code
  const dentist = await dentistApi(request, user);
  const status = (await (await dentist.get('/patient-pages/engine/status')).json()) as { pro: boolean; free: number; pageIds: string[] };
  expect([status.pro, status.free, status.pageIds.length]).toEqual([false, 3, 3]);
  const [p1, , , p4, p5] = pageIds.map((r) => String(r.id)) as [string, string, string, string, string];
  const locked = await dentist.post(`/patient-pages/${p4}/notify`);
  expect(locked.status()).toBe(402);
  expect(((await locked.json()) as { error: { code: string } }).error.code).toBe('patient_engine_locked');
  expect((await dentist.post(`/patient-pages/${p4}/engine`)).status()).toBe(402);
  const ok = await dentist.post(`/patient-pages/${p1}/notify`);
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ sent: 0 });
  expect(await enginePages(userId)).toBe(3);
  expect(await (await dentist.get('/patient-pages/insights/summary?since=0')).json()).toMatchObject({ pro: true });
  expect(await (await dentist.get(`/patient-pages/${p4}/insights`)).json()).toMatchObject({ pro: false, details: null });
  expect(await (await dentist.get(`/patient-pages/${p1}/insights`)).json()).toMatchObject({ pro: true });

  // ---------------------------------------------------------------- Home: ONE slim row, the warning first, the meter, no notes
  await page.goto('/');
  const row = page.getByTestId('patient-feedback-row');
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row.getByTestId('feedback-row-alert')).toContainText('1 needs a look', { timeout: 60_000 });
  await expect(row.getByTestId('feedback-row-average')).toContainText('2.0');
  await expect(row.getByTestId('feedback-row-meter')).toContainText('Free: 3 of 3 cases');
  await expect(row).not.toContainText(LOW);
  await expect(page.getByTestId('patient-ratings')).toHaveCount(0);
  expect((await row.boundingBox())!.height).toBeLessThan(220);
  await row.screenshot({ path: 'beta-shots/j20-home-row.png' });

  // ---------------------------------------------------------------- the menu line, under Cases: desktop rail, then the phone menu
  const rail = page.locator('aside');
  const names = await rail.getByRole('link').allInnerTexts();
  expect(names.map((n) => n.trim()).filter(Boolean).slice(0, 3)).toEqual(['Home', 'Cases', 'Patient feedback']);
  await row.getByTestId('feedback-row-link').click();
  await expect(page).toHaveURL(/\/feedback$/);
  await expect(rail.getByRole('link', { name: 'Patient feedback' })).toHaveAttribute('aria-current', 'page');

  // ---------------------------------------------------------------- Patient feedback: the three chips, the badge progress, the warning section, the details of the free cases and the lock
  const fb = page.getByTestId('feedback-page');
  await expect(fb.getByTestId('fb-needs-look')).toContainText('Emad E.', { timeout: 60_000 });
  await expect(fb.getByTestId('fb-needs-look')).toContainText(LOW);
  await expect(fb.getByTestId('fb-chip-reminders-state')).toHaveText('On');
  await expect(fb.getByTestId('fb-chip-reviews-state')).toHaveText('Set');
  await expect(fb.getByTestId('fb-chip-portfolio-state')).toContainText('Opens at 10 cases');
  await expect(fb.getByTestId('badge-progress')).toBeVisible();
  await expect(fb.getByTestId('fb-details-note')).toContainText('These details cover your 3 free cases');
  await expect(fb.getByTestId('fb-lock')).toContainText('Your 3 free cases are used');
  await expect(fb.getByTestId('fb-lock-upgrade')).toHaveAttribute('href', '/subscription');
  await fb.getByTestId('fb-chip-reviews').click();
  await expect(page).toHaveURL(/\/settings\/reminders#reminders-review$/);
  await expect(page.locator('#reminders-review')).toBeFocused();

  // ---------------------------------------------------------------- Settings -> Patient reminders: the calm lock, the meter, Upgrade
  const lock = page.getByTestId('reminders-lock');
  await expect(lock).toContainText('Your 3 free cases are used');
  await expect(lock).toContainText('Patients can always rate their visits');
  await expect(page.getByTestId('reminders-meter')).toContainText('Free: 3 of 3 cases');
  await expect(lock.getByTestId('reminders-lock-upgrade')).toHaveAttribute('href', '/subscription');
  await lock.screenshot({ path: 'beta-shots/j20-settings-lock.png' });

  // ---------------------------------------------------------------- the portfolio: a free case holds 3 patients and the badge needs 5, so the card says so and offers Pro
  await seedExports(user.email, 10);
  await page.goto('/portfolio');
  await page.getByRole('button', { name: 'Create my page' }).click();
  await expect(page.getByText('Not published')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('badge-progress')).toHaveAttribute('data-state', 'locked');
  await expect(page.getByTestId('badge-locked')).toContainText('Your free cases cover 3 patients and the badge needs 5');
  await expect(page.locator('#pf-rating')).toBeDisabled();
  await page.goto('/feedback');
  await expect(page.getByTestId('fb-chip-portfolio-state')).toHaveText('Pro');

  // ---------------------------------------------------------------- the case window of a locked case, and of a case that uses a free place
  await page.goto(urls[3]!.replace(/\/[a-z]+$/, '/track'));
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  await expect(page.getByRole('dialog').getByTestId('pp-engine-lock')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await page.goto(urls[0]!.replace(/\/[a-z]+$/, '/track'));
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  await expect(page.getByRole('dialog').getByTestId('pp-engine-line')).toContainText('uses one of your 3 free cases', { timeout: 30_000 });
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------------- no squeeze: the new surfaces (Home row, feedback page and chips, the lock cards, the case window) from 320 px to 1024 px, English and Arabic
  const squeezed: SqueezeResult[] = [];
  for (const lang of ['en', 'ar']) {
    await page.evaluate((l) => localStorage.setItem('cc.lang', l), lang);
    for (const width of [320, 390, 440, 768, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of ['/', '/feedback', '/settings/reminders', '/portfolio']) {
        await page.goto(path);
        await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(700);
        const r = await findSqueezeViolations(page, `${path} | ${lang} | ${width}`);
        if (r.violations.length > 0) squeezed.push(r);
      }
      await page.goto(urls[3]!.replace(/\/[a-z]+$/, '/track'));
      await page.getByRole('button', { name: lang === 'ar' ? /صفحة المريض/ : /Patient page/ }).first().click();
      await expect(page.getByRole('dialog').getByTestId('pp-engine-lock')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(700);
      const d = await findSqueezeViolations(page, `case window | ${lang} | ${width}`);
      if (d.violations.length > 0) squeezed.push(d);
      await page.keyboard.press('Escape');
    }
  }
  await page.evaluate(() => localStorage.setItem('cc.lang', 'en'));
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(squeezed, formatSqueeze(squeezed)).toEqual([]);

  // ---------------------------------------------------------------- the owner raises the number to 4: the 4th case opens (the owner's rule, nothing else changed)
  const rules = ((await owner.get('/admin/settings')) as { rules: Record<string, number | string> }).rules;
  await owner.put('/admin/settings/rules', { ...rules, patientEngineFree: 4 });
  expect(((await (await dentist.get('/patient-pages/engine/status')).json()) as { free: number }).free).toBe(4);
  await page.goto(urls[3]!.replace(/\/[a-z]+$/, '/track'));
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  await expect(page.getByRole('dialog').getByTestId('pp-engine-line')).toContainText('Free cases left: 1 of 4', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await pageDialog(page, {});
  expect(await enginePages(userId)).toBe(4);
  await patientSees(phone.page, (f) => f.getByText('Share your experience'), links[3]!);
  await expect(frame().locator('.L-en [data-cc="notify"]')).toHaveCount(1);
  await owner.put('/admin/settings/rules', { ...rules, patientEngineFree: 3 });

  // ---------------------------------------------------------------- Pro: the lock is gone everywhere, the 5th case opens, the server stops refusing
  await makePro(user.email);
  await page.goto('/');
  await expect(page.getByTestId('feedback-row-meter')).toHaveAttribute('data-pro', '1', { timeout: 90_000 });
  await page.goto('/settings/reminders');
  await expect(page.getByTestId('reminders-meter')).toHaveAttribute('data-pro', '1');
  await expect(page.getByTestId('reminders-lock')).toHaveCount(0);
  await page.goto(urls[4]!.replace(/\/[a-z]+$/, '/track'));
  await pageDialog(page, {});
  await expect(async () => {
    await phone.page.reload();
    await expect(frame().locator('.L-en [data-cc="notify"]')).toHaveCount(1, { timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [2500] });
  const pro = await dentistApi(request, user);
  expect(((await (await pro.get('/patient-pages/engine/status')).json()) as { pro: boolean }).pro).toBe(true);
  expect((await pro.post(`/patient-pages/${p5}/notify`)).status()).toBe(200);
  expect(await (await pro.get(`/patient-pages/${p5}/insights`)).json()).toMatchObject({ pro: true });
  await page.goto('/feedback');
  await expect(page.getByTestId('fb-lock')).toHaveCount(0);
  await expect(page.getByTestId('fb-details-note')).toHaveCount(0);
  await expect(page.getByTestId('fb-by-visit')).toBeVisible({ timeout: 60_000 });

  // ---------------------------------------------------------------- phone width, English and Arabic: nothing runs off the screen, the menu line is in the phone menu
  await page.setViewportSize({ width: 390, height: 800 });
  for (const path of ['/', '/feedback', '/settings/reminders']) {
    await page.goto(path);
    await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
    await expectNoSidewaysScroll(page, `${path} (en, phone)`);
  }
  await page.goto('/cases');
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Patient feedback' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.setItem('cc.lang', 'ar'));
  for (const path of ['/', '/feedback', '/settings/reminders']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 30_000 });
    await expectNoSidewaysScroll(page, `${path} (ar, phone)`);
  }
  await page.goto('/feedback');
  await expect(page.getByRole('heading', { name: 'آراء المرضى' })).toBeVisible();
  await expect(page.getByTestId('fb-chip-reminders')).toContainText('تذكيرات المرضى');
  const arText = await page.locator('body').innerText();
  expect(arText.match(/\b(patientEngine|feedback)\.[a-zA-Z.]+/g) ?? []).toEqual([]);
  await page.screenshot({ path: 'beta-shots/j20-feedback-ar-phone.png', fullPage: true });
  void goStep;

  watch.expectClean();
  watchPhone.expectClean();
  await phone.context.close();
});
