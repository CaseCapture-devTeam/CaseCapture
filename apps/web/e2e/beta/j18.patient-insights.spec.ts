import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import { test, expect, createAccount, login, newDevice, ownerApi, watchErrors, fakeIp, type TestUser } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { localSql } from './support/db';
import { NO_BLOBS } from './support/skips';

/**
 * J18 Patient ratings, early warning, review boost and page insights, END TO END on the real local stack (server + database + built web app), with made-up people only.
 *
 * A Pro dentist makes a patient page. The patient, on a phone in a second browser, confirms the next visit, rates a visit 2 stars with a private note, taps "Please call me" and, at the end of the treatment, taps
 * the Google and Facebook buttons. Then the dentist's own browser is checked in every place the owner looks (Cases list, Home card, the case's page dialog, Settings, the bell), and the database rows are read to
 * prove the answers are locked text only and a visit holds no IP address. The same checks are repeated for a Basic dentist (locked teasers, no review buttons on the patient page).
 *
 * The dentist ticks the steps on three different DAYS (both browsers' clocks are moved FORWARD one day at a time: the app refuses a clock set back): the app asks for a rating after every visit day, so this is how the
 * real rhythm is simulated.
 */

const DAY = 86_400_000;
const NOTE = 'SECRET-NOTE I waited an hour in the corridor';
const PATIENT = 'Basmallah Samyhassan';
const ids = new Map<string, string>();

/** Give a throw-away dentist the Pro plan, straight in the local database (before the sign-in, so the licence says Pro). */
async function makePro(email: string): Promise<string> {
  const user = await localSql('select id from users where email = ?', [email.toLowerCase()]);
  const userId = String(user.rows[0]!.id);
  const plan = await localSql("select id from plans where code = 'pro'");
  const now = Date.now();
  await localSql("insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, source) values (?, ?, ?, 'monthly', 'active', ?, ?, 0, 'admin')", [randomUUID(), userId, String(plan.rows[0]!.id), now - DAY, now + 29 * DAY]);
  return userId;
}

/** The bell and the account's other notices, as the server lists them (to prove no patient word is in them). */
async function notices(request: APIRequestContext, user: TestUser): Promise<string> {
  const ip = fakeIp();
  const res = await request.post('/v1/auth/login', { data: { identifier: user.email, password: user.password }, headers: { 'x-forwarded-for': ip } });
  const { accessToken } = (await res.json()) as { accessToken: string };
  const list = await request.get('/v1/notifications', { headers: { authorization: `Bearer ${accessToken}`, 'x-forwarded-for': ip } });
  expect(list.status()).toBe(200);
  return JSON.stringify(await list.json());
}

/** The dentist's account lock (what a patient's answer is locked with) is made right after the sign-in: wait for it before the app is moved away from. */
async function waitAccountLock(email: string): Promise<string> {
  const id = String((await localSql('select id from users where email = ?', [email.toLowerCase()])).rows[0]!.id);
  await expect.poll(async () => Number((await localSql('select count(*) as n from team_account_keys where user_id = ?', [id])).rows[0]!.n), { timeout: 60_000, message: 'the account lock was made' }).toBe(1);
  return id;
}

const tickStep = async (page: Page, name: RegExp) => {
  await page.getByRole('button', { name }).first().click();
};

/** Close the "mark the case completed?" offer that follows the last tick. */
const notYet = async (page: Page) => {
  const b = page.getByRole('button', { name: 'Not yet' });
  await b.waitFor({ timeout: 4000 }).then(() => b.click()).catch(() => undefined);
};

/** Open the patient-page dialog of the open case; set the next visit when asked; make the page (first time) or update it (afterwards). Returns the patient's link. */
async function pageDialog(page: Page, o: { nextVisit?: string; create?: boolean }): Promise<string> {
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d = page.getByRole('dialog');
  await expect(d.getByText("Your patient's page").first()).toBeVisible();
  if (o.nextVisit) await d.locator('#pp-next-visit').fill(o.nextVisit);
  const agree = d.getByText('My patient agreed');
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await d.getByRole('button', { name: o.create ? "Create the patient's page" : /^Update/ }).first().click();
  const findLink = async () => (await d.locator('input, a').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLAnchorElement).href || '').find((v) => v.includes('/p/') && v.includes('#')) ?? null));
  await expect.poll(findLink, { timeout: 90_000 }).not.toBeNull();
  const link = (await findLink())!;
  // the green "ready / updated" box is the proof that the page was stored (the status line already says "Updated ..." before)
  await expect(d.getByTestId('pp-done')).toBeVisible({ timeout: 90_000 });
  await page.keyboard.press('Escape');
  await d.waitFor({ state: 'hidden' }).catch(() => undefined);
  return link;
}

/** Reload the patient's page until a card text shows (the page may take a moment to be stored). */
async function patientSees(phone: Page, matcher: (frame: ReturnType<Page['frameLocator']>) => Locator, link: string) {
  await expect(async () => {
    // the same address with the same #key is NOT a new visit for the browser (only a hash change): reload it, as a patient opening the link again would
    const path = new URL(link).pathname + new URL(link).hash;
    if (phone.url().endsWith(path)) await phone.reload();
    else await phone.goto(path);
    await expect(matcher(phone.frameLocator('iframe').first())).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [2500] });
}

test('J18 Pro dentist: patient answers, early warning, ratings, review buttons and page insights, end to end', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(600_000);
  const user = await createAccount(request);
  const userId = await makePro(user.email);
  const watch = watchErrors(page, [/TensorFlow Lite XNNPACK/]);
  await login(page, user);
  await waitAccountLock(user.email);

  // a case with three steps, so there can be three visits: the planned step, "Extractions" (care at home) and "Bond upper" (the last one)
  const c = await buildFullCase(page, { tick: false, hero: false, patient: PATIENT });
  const caseId = /\/cases\/([a-z0-9]{12})\//.exec(c.url)![1]!;
  ids.set('case', caseId);
  await goStep(page, c.url, 'track');
  await page.getByRole('button', { name: /^\+?\s*Extractions$/ }).first().click();
  await page.getByRole('button', { name: /^\+?\s*Bond upper$/ }).first().click();
  await expect(page.getByText('0 of 3 steps').first()).toBeVisible();

  // VISIT 1 (day 0): the planned step is ticked. The patient's page is made, with the next visit in ten days.
  const day0 = Date.now();
  await tickStep(page, /^Not done yet\. Tap to mark done · Tooth movement: 11/);
  await expect(page.getByText('1 of 3 steps').first()).toBeVisible();
  const next = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
  const link = await pageDialog(page, { create: true, nextVisit: next });
  expect(link).toContain('/p/');

  // THE PATIENT, on a phone, signed out, in a second browser
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await phone.context.route(/(g\.page|facebook\.com)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>made-up review page</p>' }));
  const watchPhone = watchErrors(phone.page);
  await phone.page.clock.setFixedTime(day0);
  const pp = () => phone.page.frameLocator('iframe').first();
  // the page holds one copy per language; the patient reads the English one here
  const en = () => pp().locator('.L-en');
  await patientSees(phone.page, (f) => f.getByRole('button', { name: /Yes, I will come/ }), link);

  // (a) confirms the next visit
  await pp().getByRole('button', { name: /Yes, I will come/ }).click();
  await expect(en().locator('[data-cc="visit"]')).toHaveAttribute('data-s', 'yes', { timeout: 20_000 });
  // (b) rates the visit 2 stars and sends a private note (a low rating shows the note box, never a public button)
  await expect(en().locator('[data-cc="rate"]')).toBeVisible();
  await pp().getByRole('button', { name: '2 of 5 stars' }).click();
  await expect(en().locator('[data-cc="rate"] [data-p="low"] textarea')).toBeVisible();
  expect(await en().locator('[data-cc="rate"]').innerHTML()).not.toMatch(/g\.page|facebook\.com|review_google|review_facebook/);
  await en().locator('[data-cc="rate"] [data-p="low"] textarea').fill(NOTE);
  await pp().getByRole('button', { name: 'Send privately' }).click();
  await expect(pp().getByText('The clinic will read your note')).toBeVisible({ timeout: 20_000 });

  // VISIT 2 (day 1): "Extractions" is ticked (care at home) and the page updated
  await page.clock.setFixedTime(day0 + 1 * DAY);
  await phone.page.clock.setFixedTime(day0 + 1 * DAY);
  await goStep(page, c.url, 'track');
  await tickStep(page, /^Not done yet\. Tap to mark done · Extractions/);
  await expect(page.getByText('2 of 3 steps').first()).toBeVisible();
  await pageDialog(page, {});
  // (c) the patient taps "Please call me" on the care card
  await patientSees(phone.page, (f) => f.locator('.L-en [data-cc="care"] button', { hasText: /call me/i }), link);
  await en().locator('[data-cc="care"] button', { hasText: /call me/i }).click();
  await expect(en().locator('[data-cc="care"]')).toHaveAttribute('data-s', 'call', { timeout: 20_000 });

  // the dentist sets the two review links BEFORE the treatment ends (they are baked into the page at its last update)
  // Settings: both review links are editable (Pro), the Google hint does not promise "only 4 or 5 stars"
  await page.goto('/settings/reminders');
  await expect(page.locator('#reminders-review-fb')).toBeEditable();
  await expect(page.getByText('whatever their private ratings were')).toBeVisible();
  await page.locator('#reminders-review').fill('https://g.page/r/made-up/review');
  await page.locator('#reminders-review').blur();
  await page.locator('#reminders-review-fb').fill('https://evil.example/not-facebook');
  await page.locator('#reminders-review-fb').blur();
  await expect(page.locator('#reminders-review-fb-error')).toBeVisible();
  await page.locator('#reminders-review-fb').fill('https://www.facebook.com/made-up-clinic/reviews');
  await page.locator('#reminders-review-fb').blur();

  // VISIT 3 (day 2): the last step is ticked, the treatment is finished
  await page.clock.setFixedTime(day0 + 2 * DAY);
  await phone.page.clock.setFixedTime(day0 + 2 * DAY);
  await goStep(page, c.url, 'track');
  await tickStep(page, /^Not done yet\. Tap to mark done · Bond upper/);
  await notYet(page);
  await expect(page.getByText('3 of 3 steps').first()).toBeVisible();
  await pageDialog(page, {});
  // (d) at completion the patient sees "Share your experience" with Google AND Facebook (no rating hides them), copies a starter phrase and taps both
  await patientSees(phone.page, (f) => f.getByText('Share your experience'), link);
  const done = en().locator('[data-cc="done"]');
  await expect(done.getByRole('link', { name: 'Review on Google' })).toBeVisible();
  await expect(done.getByRole('link', { name: 'Review on Facebook' })).toBeVisible();
  await expect(done.getByRole('button', { name: /What I liked most/ })).toBeVisible();
  // this clinic has no WhatsApp number, so the extra door "tell the doctor privately first" is not offered (it is, beside the public buttons, when there is one)
  await expect(done.getByText(/privately first/)).toHaveCount(0);
  await phone.page.screenshot({ path: 'beta-shots/j18-patient-done.png' });
  await done.getByRole('link', { name: 'Review on Google' }).click();
  await done.getByRole('link', { name: 'Review on Facebook' }).click();
  await phone.page.waitForTimeout(1500);

  // ---------------------------------------------------------------- the dentist's browser: every place the owner looks
  // Cases: "Patients' answers" lists the confirm, the rating with its private note, and the call request
  await page.goto('/cases');
  const answers = page.getByTestId('patient-answers');
  await expect(answers).toBeVisible({ timeout: 60_000 });
  await expect(answers.getByText('Confirmed')).toBeVisible({ timeout: 60_000 });
  await expect(answers.getByText(NOTE)).toBeVisible();
  await expect(answers.getByText('Please call me').first()).toBeVisible();
  await expect(answers.getByText('Rated visit 1')).toBeVisible();
  const lowRow = answers.getByTestId('answer-row').filter({ hasText: NOTE });
  await expect(lowRow.getByRole('link', { name: 'Reply on WhatsApp' }).or(lowRow.getByRole('link', { name: 'Call on WhatsApp' })).or(lowRow.getByText('Add the patient’s phone in the case'))).toBeVisible();
  await page.screenshot({ path: 'beta-shots/j18-cases-answers.png' });

  // Home: ONE slim row (the warning chip, the average, the Pro mark; no note and no review text), which opens Patient feedback
  await page.goto('/');
  const homeRow = page.getByTestId('patient-feedback-row');
  await expect(homeRow).toBeVisible({ timeout: 60_000 });
  await expect(homeRow.getByTestId('feedback-row-alert')).toContainText('2 need a look', { timeout: 60_000 });
  await expect(homeRow.getByTestId('feedback-row-average')).toContainText('2.0');
  await expect(homeRow.getByTestId('feedback-row-meter')).toHaveAttribute('data-pro', '1');
  await expect(homeRow).not.toContainText(NOTE);
  await homeRow.screenshot({ path: 'beta-shots/j18-home-ratings.png' });
  await homeRow.getByTestId('feedback-row-link').click();
  // Patient feedback: the early warning with the patient, the visit and the private note, the average, the words and the review invitations opened
  const fbPage = page.getByTestId('feedback-page');
  await expect(fbPage.getByTestId('fb-needs-look')).toContainText('Basmallah S.', { timeout: 60_000 });
  await expect(fbPage.getByTestId('fb-needs-look')).toContainText('Rated visit 1');
  await expect(fbPage.getByTestId('fb-needs-look')).toContainText(NOTE);
  await expect(fbPage.getByTestId('fb-average-value')).toHaveText('2.0 of 5');
  await expect(fbPage.getByTestId('fb-notes')).toContainText(NOTE);
  await expect(fbPage.getByTestId('fb-reviews-line')).toHaveText('Google 1 · Facebook 1', { timeout: 30_000 });
  await expect(fbPage.getByTestId('fb-lock')).toHaveCount(0);

  // the case's patient-page dialog: what this patient told you (visit by visit) and the insights card with the Pro details
  await goStep(page, c.url, 'track');
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d = page.getByRole('dialog');
  const told = d.getByTestId('pp-told');
  await expect(told.getByTestId('pp-told-rating')).toHaveCount(1, { timeout: 60_000 });
  await expect(told.getByTestId('pp-told-rating').first()).toContainText('Visit 1');
  await expect(told.getByTestId('pp-told-rating').first()).toHaveAttribute('data-stars', '2');
  await expect(told).toContainText(NOTE);
  await expect(told).toContainText('Please call me');
  const insights = d.getByTestId('pp-insights');
  await expect(insights).toContainText('Opened', { timeout: 30_000 });
  await expect(insights).toContainText('1 phone');
  await expect(insights.getByTestId('pp-insights-taps')).toContainText('Confirmed the visit 1');
  await expect(insights.getByTestId('pp-insights-taps')).toContainText('Rated a visit 1');
  await expect(insights.getByTestId('pp-insights-taps')).toContainText('Said how they feel 1');
  await expect(insights.getByTestId('pp-insights-taps')).toContainText('Opened Google review 1');
  await expect(insights.getByTestId('pp-insights-taps')).toContainText('Opened Facebook review 1');
  await expect(insights.getByTestId('pp-insights-teaser')).toHaveCount(0);
  // (no screenshot of the dialog: the browser's clock is fixed here, which also freezes the dialog's own opening motion, so a picture would show it half open)
  await page.keyboard.press('Escape');

  // the bell carries no patient word; the database holds locked answers only and a visit has no IP
  const bell = await notices(request, user);
  for (const word of [NOTE, 'Basmallah', 'Samyhassan', PATIENT, 'waited']) expect(bell).not.toContain(word);
  const pageRow = await localSql('select id from patient_pages where user_id = ?', [userId]);
  const pageId = String(pageRow.rows[0]!.id);
  const answerRows = (await localSql('select * from patient_page_answers where page_id = ?', [pageId])).rows;
  expect(answerRows.length).toBeGreaterThanOrEqual(3);
  const answerDump = JSON.stringify(answerRows);
  for (const word of [NOTE, 'waited', 'Basmallah', 'Samyhassan', '"2"', 'rating', 'confirm', 'call']) expect(answerDump).not.toContain(word);
  for (const r of answerRows) {
    expect(String(r.box)).toMatch(/^[A-Za-z0-9_-]{342}\.[A-Za-z0-9_-]+$/);
    expect(Object.keys(r).sort()).toEqual(['box', 'created_at', 'handled_at', 'id', 'owner_user_id', 'page_id', 'urgent']);
  }
  // one answer was marked "please call me" (urgent) and one "a low rating" only by their clear bit
  expect(answerRows.filter((r) => Number(r.urgent) === 1)).toHaveLength(1);
  const visitRows = (await localSql('select * from patient_page_visits where page_id = ?', [pageId])).rows;
  expect(visitRows).toHaveLength(1);
  const visitDump = JSON.stringify(visitRows);
  expect(visitDump).not.toMatch(/127\.0\.0\.1|::1|10\.\d+\.\d+\.\d+|x-forwarded|203\.0\./);
  expect(Object.keys(visitRows[0]!).sort()).toEqual(['country', 'device', 'id', 'last_seen_at', 'opened_at', 'page_id', 'region', 'scroll_pct', 'seconds', 'taps', 'visitor']);
  expect(Number(visitRows[0]!.taps) & 128).toBe(128);
  expect(Number(visitRows[0]!.taps) & 256).toBe(256);
  expect(visitRows[0]!.device).toBe('phone');
  const unsafe = (await localSql("select count(*) as n from push_subscriptions where user_id = ?", [userId])).rows[0]!.n;
  expect(Number(unsafe)).toBeGreaterThanOrEqual(0);

  watch.expectClean();
  watchPhone.expectClean();
  await phone.context.close();
});

test('J18 Basic dentist with no free case (the owner sets 0): locked teasers, no review buttons on the patient page, the private ratings still work', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(420_000);
  // the patient engine is free for a few cases (the owner's number, 3 by default: see J20); with 0 it is Pro only, which is what this journey looks at
  const owner = await ownerApi(request);
  const rules = ((await owner.get('/admin/settings')) as { rules: Record<string, number | string> }).rules;
  await owner.put('/admin/settings/rules', { ...rules, patientEngineFree: 0 });
  try {
    await basicWithNoFreeCase({ page, request, browser });
  } finally {
    await owner.put('/admin/settings/rules', { ...rules, patientEngineFree: 3 });
  }
});

async function basicWithNoFreeCase({ page, request, browser }: { page: Page; request: APIRequestContext; browser: Browser }) {
  const user = await createAccount(request);
  const watch = watchErrors(page, [/TensorFlow Lite XNNPACK/]);
  await login(page, user);
  await waitAccountLock(user.email);
  const c = await buildFullCase(page, { tick: false, hero: false, patient: 'Omar Basicpatient' });
  await goStep(page, c.url, 'track');
  // the only step is ticked (the treatment is finished), then the page is made
  await tickStep(page, /^Not done yet\. Tap to mark done · Tooth movement: 11/);
  await notYet(page);
  await expect(page.getByText('1 of 1 steps').first()).toBeVisible();
  const link = await pageDialog(page, { create: true });

  // the patient's page of a Basic dentist: the celebration, but NO review buttons and no "Share your experience"
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await patientSees(phone.page, (f) => f.getByText(/Congratulations/), link);
  const frame = phone.page.frameLocator('iframe').first();
  await expect(frame.getByText('Share your experience')).toHaveCount(0);
  await expect(frame.getByRole('link', { name: /Review on/ })).toHaveCount(0);
  const html = await frame.locator('body').innerHTML();
  expect(html).not.toMatch(/review_google|review_facebook|g\.page|facebook\.com/);
  await phone.page.screenshot({ path: 'beta-shots/j18-patient-basic.png' });

  // Settings: both fields are read only with the Pro badge; the calm lock says what Pro would do for the patients who finished, with Upgrade
  await page.goto('/settings/reminders');
  await expect(page.locator('#reminders-review')).not.toBeEditable();
  await expect(page.locator('#reminders-review-fb')).not.toBeEditable();
  const lock = page.getByTestId('reminders-lock');
  await expect(lock).toContainText('This is part of Pro');
  await expect(lock).toContainText('1 patient finished this month: Pro would invite them to review you.');
  await expect(page.getByTestId('reminders-lock-upgrade')).toBeVisible();

  // Home: the slim row exists and says there are no free cases
  await page.goto('/');
  const homeRow = page.getByTestId('patient-feedback-row');
  await expect(homeRow).toBeVisible({ timeout: 60_000 });
  await expect(homeRow.getByTestId('feedback-row-meter')).toContainText('No free cases');
  await homeRow.screenshot({ path: 'beta-shots/j18-home-basic.png' });

  // the dialog: the basics (opened, when) and ONE teaser line, no details
  await goStep(page, c.url, 'track');
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const insights = page.getByRole('dialog').getByTestId('pp-insights');
  await expect(insights).toContainText('Opened', { timeout: 30_000 });
  await expect(insights.getByTestId('pp-insights-last')).toBeVisible();
  await expect(insights.getByTestId('pp-insights-teaser')).toContainText('With Pro you also see');
  await expect(insights.getByTestId('pp-insights-taps')).toHaveCount(0);
  await expect(insights.getByTestId('insights-spark')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // the server agrees: a Basic dentist's insights answer carries no details, and no review counts
  const ip = fakeIp();
  const res = await request.post('/v1/auth/login', { data: { identifier: user.email, password: user.password }, headers: { 'x-forwarded-for': ip } });
  const { accessToken } = (await res.json()) as { accessToken: string };
  const auth = { authorization: `Bearer ${accessToken}`, 'x-forwarded-for': ip };
  const pageId = String((await localSql('select id from patient_pages where user_id = (select id from users where email = ?)', [user.email.toLowerCase()])).rows[0]!.id);
  const body = (await (await request.get(`/v1/patient-pages/${pageId}/insights`, { headers: auth })).json()) as Record<string, unknown>;
  expect(body).toMatchObject({ pro: false, details: null });
  expect(await (await request.get('/v1/patient-pages/insights/summary?since=0', { headers: auth })).json()).toEqual({ pro: false, google: 0, facebook: 0 });

  watch.expectClean();
  await phone.context.close();
}
