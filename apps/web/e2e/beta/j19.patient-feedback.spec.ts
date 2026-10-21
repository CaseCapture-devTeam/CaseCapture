import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import { test, expect, createAccount, login, newDevice, ownerApi, watchErrors, fakeIp, expectNoSidewaysScroll, type TestUser } from './support/app';
import { buildFullCase, chooseSuggestedTreatment, goStep, recordFinding, settleFirstRun } from './support/flows';
import { localSql, seedExports } from './support/db';
import { NO_BLOBS } from './support/skips';

/**
 * J19 Patient feedback overview, the bell row for a low rating, and the public rating badge with approved comments, END TO END on the real local stack
 * (server + database + built web app), with made-up people only.
 *
 * A Pro dentist has six patients with patient pages. On a phone (a second browser) five of them rate their visit with stars (a mix: 5, 2 then 5, 5, 4, 2, 5), one leaves words with the
 * "the doctor may show my words, without my name" tick, one leaves words WITHOUT the tick, one leaves a private low-rating note, the first patient rates a second visit too, and one
 * patient does not answer. Then the dentist's own browser is checked in every place: the bell row (no patient word), Home, the Patient feedback page (average, by visit, who answers,
 * early warnings and how fast they were handled), the words list with its filters, Basic against Pro, and the portfolio: "Show my patient rating" -> the dentist picks the one approved
 * comment (the other cannot be picked) -> a stranger opens `/dr/<handle>` in a fresh browser and sees the rating and the words and NO patient name -> switching it off removes both.
 * The database is read to prove the answers are ciphertext only.
 *
 * Ratings (stars): P1 5 (visit 1, with the public words) then 2 (visit 2, on the next day); P2 5 (private words); P3 4; P4 2 (private low note); P5 5; P6 does not answer.
 * By visit: visit 1 = 5, 5, 4, 2, 5 -> 4.2; visit 2 = 2 -> 2.0. All ratings: 23 / 6 = 3.8. By PATIENT (the public number): (3.5 + 5 + 4 + 2 + 5) / 5 = 3.9 from 5 patients.
 * Visits asked about: P1 2, P2..P6 1 each = 7, answered 6 -> 86 %.
 */

const DAY = 86_400_000;
const NAMES = { p0: 'Zaid Portfolio', p1: 'Aliyah Abdelmalek', p2: 'Bassem Baraka', p3: 'Carla Cassis', p4: 'Dina Darwish', p5: 'Emad Elsayed', p6: 'Farah Fouad' };
const PUBLIC_WORDS = 'Gentle and kind, I was not afraid at all.';
const PRIVATE_WORDS = 'Parking was hard but the doctor was good';
const LOW_WORDS = 'I waited too long in the corridor';

/** Give a throw-away dentist the Pro plan, straight in the local database (before the sign-in, so the licence says Pro). */
async function makePro(email: string): Promise<string> {
  const user = await localSql('select id from users where email = ?', [email.toLowerCase()]);
  const userId = String(user.rows[0]!.id);
  const plan = await localSql("select id from plans where code = 'pro'");
  const now = Date.now();
  await localSql("insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, source) values (?, ?, ?, 'monthly', 'active', ?, ?, 0, 'admin')", [randomUUID(), userId, String(plan.rows[0]!.id), now - DAY, now + 29 * DAY]);
  return userId;
}

async function api(request: APIRequestContext, user: TestUser) {
  const ip = fakeIp();
  const res = await request.post('/v1/auth/login', { data: { identifier: user.email, password: user.password }, headers: { 'x-forwarded-for': ip } });
  const { accessToken } = (await res.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}`, 'x-forwarded-for': ip };
  return { get: async (path: string) => request.get(path, { headers }) };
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

/** A case with a patient, one finding, its treatment ticked (the first visit) and one more step still to do (so it is not finished). No photos: this journey is about the patients' answers. */
async function quickCase(page: Page, patient: string): Promise<string> {
  const url = await startBlankCase(page);
  await goStep(page, url, 'patient');
  await page.locator('#p-name').fill(patient);
  await page.locator('#p-age').fill('31');
  await goStep(page, url, 'diagnose');
  await recordFinding(page, '11', 'Malposition');
  await goStep(page, url, 'plan');
  await chooseSuggestedTreatment(page, 'Tooth movement');
  await goStep(page, url, 'track');
  await page.getByRole('button', { name: /^\+?\s*Extractions$/ }).first().click();
  await page.getByRole('button', { name: /^\+?\s*Bond upper$/ }).first().click();
  await tickStep(page, /^Not done yet\. Tap to mark done · Tooth movement: 11/);
  await expect(page.getByText('1 of 3 steps').first()).toBeVisible();
  return url;
}

/** Open the patient-page dialog of the open case; make the page (first time) or update it (afterwards). Returns the patient's link. */
async function pageDialog(page: Page, o: { create?: boolean }): Promise<string> {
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
async function patientSees(phone: Page, matcher: (frame: ReturnType<Page['frameLocator']>) => Locator, link: string) {
  await expect(async () => {
    const path = new URL(link).pathname + new URL(link).hash;
    if (phone.url().endsWith(path)) await phone.reload();
    else await phone.goto(path);
    await expect(matcher(phone.frameLocator('iframe').first())).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [2500] });
}

interface Rate {
  stars: number;
  words?: string;
  /** The patient's own tick "the doctor may show my words on their public page, without my name". */
  tick?: boolean;
}

/** One patient, on their phone: open the page, tap the stars and, when they have words, write them (and tick, or not) and send. */
async function rate(phone: Page, link: string, r: Rate, wantShot?: string): Promise<void> {
  await patientSees(phone, (f) => f.getByRole('button', { name: `${r.stars} of 5 stars` }), link);
  const frame = phone.frameLocator('iframe').first();
  const en = frame.locator('.L-en');
  await frame.getByRole('button', { name: `${r.stars} of 5 stars` }).click();
  const pane = r.stars >= 4 ? 'good' : 'low';
  const box = en.locator(`[data-cc="rate"] [data-p="${pane}"]`);
  await expect(box.locator('textarea')).toBeVisible();
  // the tick is there and EMPTY for every patient who has not chosen it
  const tick = box.locator('input[type=checkbox]');
  await expect(tick).toBeVisible();
  await expect(tick).not.toBeChecked();
  await expect(box.getByText('The doctor may show my words on their public page, without my name')).toBeVisible();
  if (wantShot) await phone.screenshot({ path: wantShot });
  if (!r.words) return;
  await box.locator('textarea').fill(r.words);
  if (r.tick) await tick.check();
  await box.getByRole('button', { name: pane === 'good' ? 'Send my words' : 'Send privately' }).click();
  await expect(frame.getByText('The clinic will read your note')).toBeVisible({ timeout: 20_000 });
}

test('J19 Pro dentist: patient feedback page, bell row, rating badge and approved words on the public page, end to end', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(Number(process.env.J19_TIMEOUT ?? 1_500_000));
  const user = await createAccount(request);
  const userId = await makePro(user.email);
  const watch = watchErrors(page, [/TensorFlow Lite XNNPACK/]);
  await login(page, user);
  await waitAccountLock(user.email);

  // ---------------------------------------------------------------- the dentist's portfolio: unlocked, one finished case on it, published
  await seedExports(user.email, 10);
  await buildFullCase(page, { tick: true, patient: NAMES.p0 });
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await page.waitForTimeout(1200);
  await page.goto('/portfolio');
  await page.getByRole('button', { name: 'Create my page' }).click();
  await expect(page.getByText('Not published')).toBeVisible({ timeout: 30_000 });
  const handle = /\/dr\/([a-z0-9-]+)/.exec(await page.getByTestId('portfolio-link').innerText())![1]!;
  await page.getByRole('button', { name: 'Add cases' }).click();
  const picker = page.getByRole('dialog');
  await picker.getByText('Orthodontics').first().click();
  await picker.getByRole('button', { name: /^Add 1 case/ }).click();
  await page.getByRole('dialog').getByText(/agreed/i).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('portfolio-status')).toHaveText('Published', { timeout: 30_000 });
  // "Show my patient rating" is OFF until the dentist switches it on
  await expect(page.locator('#pf-rating')).toHaveAttribute('aria-checked', 'false');
  const publicPath = `/dr/${handle}`;

  // ---------------------------------------------------------------- six patients with a patient page each
  const links: Record<string, string> = {};
  const urls: Record<string, string> = {};
  for (const key of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] as const) {
    urls[key] = await quickCase(page, NAMES[key]);
    links[key] = await pageDialog(page, { create: true });
    expect(links[key]).toContain('/p/');
  }
  const pageIds = (await localSql('select id from patient_pages where user_id = ?', [userId])).rows.map((r) => String(r.id));
  expect(pageIds).toHaveLength(6);

  // ---------------------------------------------------------------- the patients, on a phone, signed out, in a second browser
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const watchPhone = watchErrors(phone.page);
  await rate(phone.page, links.p1!, { stars: 5, words: PUBLIC_WORDS, tick: true }, 'beta-shots/j19-patient-good-note.png');
  await rate(phone.page, links.p2!, { stars: 5, words: PRIVATE_WORDS });
  await rate(phone.page, links.p3!, { stars: 4 });
  await rate(phone.page, links.p4!, { stars: 2, words: LOW_WORDS }, 'beta-shots/j19-patient-low-note.png');
  await rate(phone.page, links.p5!, { stars: 5 });
  // P6 opens the page and does not answer

  // the answers on the server are LOCKED text: no word, no name, no star, no tick
  const answerRows = (await localSql(`select * from patient_page_answers where owner_user_id = ?`, [userId])).rows;
  expect(answerRows.length).toBeGreaterThanOrEqual(7);
  const dump = JSON.stringify(answerRows);
  for (const word of [PUBLIC_WORDS, PRIVATE_WORDS, LOW_WORDS, 'Gentle', 'Parking', 'corridor', 'share', 'rating', 'Aliyah', 'Abdelmalek', 'Bassem', 'Dina', ...Object.values(NAMES)]) expect(dump, word).not.toContain(word);
  for (const r of answerRows) {
    expect(String(r.box)).toMatch(/^[A-Za-z0-9_-]{342}\.[A-Za-z0-9_-]+$/);
    expect(Object.keys(r).sort()).toEqual(['box', 'created_at', 'handled_at', 'id', 'owner_user_id', 'page_id', 'urgent']);
  }

  // the bell: ONE generic row for the two low answers (the second does not pile up), with no word about any patient
  const bellRows = (await localSql("select type, data, read_at from notifications where user_id = ? and type = 'patient_low'", [userId])).rows;
  expect(bellRows).toHaveLength(1);
  expect(String(bellRows[0]!.data)).toBe('{}');
  expect(bellRows[0]!.read_at).toBeNull();

  // ---------------------------------------------------------------- patient 1's SECOND visit, on the next day (both clocks move forward one day: the app refuses a clock set back)
  const day1 = Date.now() + 1 * DAY;
  await page.clock.setFixedTime(day1);
  await phone.page.clock.setFixedTime(day1);
  await goStep(page, urls.p1!, 'track');
  // (a step that is not a surgery: after "Extractions" the page shows the care card first, and a patient is shown one call to act at a time)
  await tickStep(page, /^Not done yet\. Tap to mark done · Bond upper/);
  await expect(page.getByText('2 of 3 steps').first()).toBeVisible();
  await pageDialog(page, {});
  await rate(phone.page, links.p1!, { stars: 2 });
  await expect(async () => {
    const n = (await localSql('select count(*) as n from patient_page_answers where owner_user_id = ?', [userId])).rows[0]!.n;
    expect(Number(n)).toBeGreaterThanOrEqual(9);
  }).toPass({ timeout: 30_000 });
  // still ONE unread bell row (the dentist has not opened the bell yet)
  expect(Number((await localSql("select count(*) as n from notifications where user_id = ? and type = 'patient_low'", [userId])).rows[0]!.n)).toBe(1);

  // ---------------------------------------------------------------- the dentist: the bell
  const dentist = await api(request, user);
  const notices = await (await dentist.get('/v1/notifications')).text();
  for (const word of [...Object.values(NAMES), PUBLIC_WORDS, PRIVATE_WORDS, LOW_WORDS, 'Dina', 'stars', 'rating']) expect(notices, word).not.toContain(word);
  expect(notices).toContain('patient_low');
  await page.goto('/');
  const homeRow = page.getByTestId('patient-feedback-row');
  await expect(homeRow).toBeVisible({ timeout: 60_000 });
  await expect(homeRow.getByTestId('feedback-row-alert')).toContainText('2 need a look', { timeout: 60_000 });
  await page.getByRole('button', { name: /Notifications/ }).filter({ visible: true }).first().click();
  const bellRow = page.getByRole('menuitem', { name: /A patient needs your attention/ });
  await expect(bellRow).toBeVisible();
  // the row says nothing about who or what
  expect(await bellRow.innerText()).not.toMatch(/Aliyah|Dina|star|rating|waited/i);
  await bellRow.click();
  // the bell opens Patient feedback, where "Needs a look" lists the patients
  await expect(page).toHaveURL(/\/feedback$/);

  // ---------------------------------------------------------------- the Patient feedback page (Pro)
  const fb = page.getByTestId('feedback-page');
  await expect(fb.getByTestId('fb-average-value')).toHaveText('3.8 of 5', { timeout: 60_000 });
  await expect(fb.getByTestId('fb-average')).toContainText('from 6 ratings');
  await expect(fb.getByTestId('fb-recent-value')).toHaveText('3.8 of 5');
  await expect(fb.getByTestId('fb-alerts-open')).toContainText('2 patients');
  await expect(fb.getByTestId('fb-trend').locator('svg').first()).toBeVisible();
  // by visit
  const byVisit = fb.getByTestId('fb-by-visit');
  await expect(byVisit).toContainText('Visit 1');
  await expect(byVisit).toContainText('4.2★');
  await expect(byVisit).toContainText('Visit 2');
  await expect(byVisit).toContainText('2.0★');
  await expect(fb.getByTestId('fb-by-specialty')).toContainText('Orthodontics');
  await expect(fb.getByTestId('fb-by-specialty')).toContainText('3.8★');
  // who answers: 7 visits asked about, 6 rated
  await expect(fb.getByTestId('fb-response-line')).toHaveText('6 of 7 visits were rated');
  await expect(fb.getByTestId('fb-response-rate')).toHaveText('86% answered');
  // early warnings: the two low ratings, both still open
  await expect(fb.getByTestId('fb-warnings-total')).toContainText('2 early warnings');
  await expect(fb.getByTestId('fb-warnings-open')).toHaveText('2 still open');
  await expect(fb.getByTestId('fb-warnings-handled')).toHaveText('0 marked Done');
  // review invitations opened (Pro): nobody finished, so none
  await expect(fb.getByTestId('fb-reviews-line')).toHaveText('Google 0 · Facebook 0', { timeout: 30_000 });
  await expect(fb.getByTestId('fb-locked')).toHaveCount(0);
  // the patients' words: three notes, filters, and only the allowed one can be shown on the portfolio
  const notes = fb.getByTestId('fb-note');
  await expect(notes).toHaveCount(3);
  const publicNote = notes.filter({ hasText: PUBLIC_WORDS });
  const privateNote = notes.filter({ hasText: PRIVATE_WORDS });
  const lowNote = notes.filter({ hasText: LOW_WORDS });
  await expect(publicNote.getByTestId('fb-note-allowed')).toBeVisible();
  await expect(privateNote.getByTestId('fb-note-allowed')).toHaveCount(0);
  await expect(privateNote.getByTestId('fb-note-show')).toHaveCount(0);
  await expect(lowNote.getByTestId('fb-note-show')).toHaveCount(0);
  await fb.locator('[data-filter="low"]').click();
  await expect(notes).toHaveCount(1);
  await expect(notes.first()).toContainText(LOW_WORDS);
  await fb.locator('[data-filter="happy"]').click();
  await expect(notes).toHaveCount(2);
  await fb.locator('[data-filter="allowed"]').click();
  await expect(notes).toHaveCount(1);
  await expect(notes.first()).toContainText(PUBLIC_WORDS);
  await fb.locator('[data-filter="all"]').click();
  // the allowed words cannot be shown until "Show my patient rating" is switched on, and it says why
  await expect(publicNote.getByTestId('fb-note-reason')).toContainText('Switch on “Show my patient rating”');
  await fb.screenshot({ path: 'beta-shots/j19-feedback-pro.png' });

  // how fast the warnings were handled: the dentist marks the 2-star low note Done in "Needs a look"
  await page.goto('/feedback');
  const alerts = page.getByTestId('fb-needs-look');
  await expect(alerts).toBeVisible({ timeout: 60_000 });
  await alerts.getByTestId('answer-row').filter({ hasText: LOW_WORDS }).getByRole('button', { name: 'Done' }).click();
  await expect(alerts.getByTestId('answer-row')).toHaveCount(1, { timeout: 30_000 });
  await page.goto('/feedback');
  await expect(page.getByTestId('fb-warnings-open')).toHaveText('1 still open', { timeout: 60_000 });
  await expect(page.getByTestId('fb-warnings-handled')).toHaveText('1 marked Done');
  await expect(page.getByTestId('fb-warnings-median')).toContainText('less than an hour');
  await expect(page.getByTestId('fb-warnings-day')).toHaveText('1 within a day');

  // ---------------------------------------------------------------- portfolio: switch the rating on, choose the one approved comment
  await page.goto('/portfolio');
  const sw = page.locator('#pf-rating');
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('portfolio-rating-preview')).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 });
  // by PATIENT: (3.5 + 5 + 4 + 2 + 5) / 5 = 3.9 from 5 patients (not 23 / 6 from 6 taps)
  await expect(page.getByTestId('portfolio-rating-line')).toHaveText('3.9★ from 5 patients', { timeout: 30_000 });
  await expect(page.getByTestId('portfolio-rating-comments')).toHaveText('No comments chosen yet');
  const stored = (await localSql('select rating_on, rating_avg10, rating_count from portfolio_pages where user_id = ?', [userId])).rows[0]!;
  expect([Number(stored.rating_on), Number(stored.rating_avg10), Number(stored.rating_count)]).toEqual([1, 39, 5]);
  await page.screenshot({ path: 'beta-shots/j19-portfolio-card.png' });

  await page.getByTestId('portfolio-rating-choose').click();
  await expect(page).toHaveURL(/\/feedback$/);
  const pn = page.getByTestId('fb-note').filter({ hasText: PUBLIC_WORDS });
  // the note without the tick still has no button
  await expect(page.getByTestId('fb-note').filter({ hasText: PRIVATE_WORDS }).getByTestId('fb-note-show')).toHaveCount(0);
  await pn.getByTestId('fb-note-show').click();
  const dialog = page.getByTestId('pick-dialog');
  await expect(dialog.getByTestId('pick-original')).toHaveText(PUBLIC_WORDS);
  await expect(dialog.getByTestId('pick-problem')).toHaveText('');
  // the dentist may shorten it, never rewrite it
  await dialog.getByTestId('pick-text').fill('Gentle and wonderful');
  await expect(dialog.getByTestId('pick-problem')).toContainText('not the patient’s words');
  await expect(page.getByTestId('pick-confirm')).toBeDisabled();
  await dialog.getByTestId('pick-text').fill('Gentle and kind, I was not afraid at all');
  await expect(dialog.getByTestId('pick-problem')).toHaveText('');
  await page.getByTestId('pick-confirm').click();
  await expect(pn.getByTestId('fb-note-chosen')).toBeVisible({ timeout: 30_000 });
  const comment = (await localSql('select source_id, text, month, position from portfolio_testimonials where user_id = ?', [userId])).rows;
  expect(comment).toHaveLength(1);
  expect(String(comment[0]!.text)).toBe('Gentle and kind, I was not afraid at all');
  expect(String(comment[0]!.month)).toMatch(/^\d{4}-\d{2}$/);
  // nothing about the patient is in the stored comment or the page row
  const publicRows = JSON.stringify([...comment, (await localSql('select * from portfolio_pages where user_id = ?', [userId])).rows[0]]);
  for (const name of Object.values(NAMES)) expect(publicRows).not.toContain(name.split(' ')[0]!);

  // ---------------------------------------------------------------- a stranger opens the public page in a fresh browser
  const stranger = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const watchPublic = watchErrors(stranger.page);
  await stranger.page.goto(publicPath);
  await expect(stranger.page.getByTestId('portfolio-rating')).toHaveText('3.9★ from 5 patients', { timeout: 30_000 });
  const quote = stranger.page.getByTestId('portfolio-testimonial');
  await expect(quote).toHaveCount(1);
  await expect(quote).toContainText('Gentle and kind, I was not afraid at all');
  await expect(quote).toContainText('A patient ·');
  await expect(stranger.page.getByText(PRIVATE_WORDS)).toHaveCount(0);
  await expect(stranger.page.getByText(LOW_WORDS)).toHaveCount(0);
  const publicText = await stranger.page.locator('body').innerText();
  const publicApi = await (await request.get(`/v1/public/portfolio/${handle}`, { headers: { 'x-forwarded-for': fakeIp() } })).text();
  for (const name of Object.values(NAMES)) {
    for (const part of name.split(' ')) {
      expect(publicText, `page shows ${part}`).not.toContain(part);
      expect(publicApi, `api shows ${part}`).not.toContain(part);
    }
  }
  expect(JSON.parse(publicApi)).toMatchObject({ rating: { average: 3.9, count: 5 }, testimonials: [{ text: 'Gentle and kind, I was not afraid at all' }] });
  expect(Object.keys(JSON.parse(publicApi).testimonials[0]).sort()).toEqual(['id', 'month', 'text']);
  await expectNoSidewaysScroll(stranger.page, 'public portfolio with the rating');
  await stranger.page.screenshot({ path: 'beta-shots/j19-public-page.png' });
  watchPublic.expectClean();

  // ---------------------------------------------------------------- switching it off removes both from the public page and from our server
  await page.goto('/portfolio');
  await expect(page.locator('#pf-rating')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#pf-rating').click();
  await expect(page.locator('#pf-rating')).toHaveAttribute('aria-checked', 'false', { timeout: 30_000 });
  // our server already holds nothing; the public page answers are kept by browsers and the network for at most 30 seconds (`max-age=30`), so a reload may show the old page for that long
  await expect(async () => {
    await stranger.page.reload();
    await expect(stranger.page.getByTestId('portfolio-case').first()).toBeVisible({ timeout: 10_000 });
    await expect(stranger.page.getByTestId('portfolio-rating')).toHaveCount(0, { timeout: 2000 });
    await expect(stranger.page.getByTestId('portfolio-testimonial')).toHaveCount(0, { timeout: 2000 });
  }).toPass({ timeout: 75_000, intervals: [5000] });
  await expect(stranger.page.getByText('What patients say')).toHaveCount(0);
  expect((await localSql('select count(*) as n from portfolio_testimonials where user_id = ?', [userId])).rows[0]!.n).toBe(0);
  const off = (await localSql('select rating_on, rating_avg10, rating_count from portfolio_pages where user_id = ?', [userId])).rows[0]!;
  expect([Number(off.rating_on), off.rating_avg10, off.rating_count]).toEqual([0, null, null]);

  // ---------------------------------------------------------------- Arabic, on a phone: right to left, nothing runs off the screen
  await page.setViewportSize({ width: 390, height: 800 });
  await page.evaluate(() => localStorage.setItem('cc.lang', 'ar'));
  await page.goto('/feedback');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'آراء المرضى' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('fb-average-value')).toBeVisible();
  await expectNoSidewaysScroll(page, 'feedback (ar, phone)');
  const arText = await page.locator('body').innerText();
  expect(arText.match(/\bfeedback\.[a-zA-Z.]+/g) ?? []).toEqual([]);
  await page.screenshot({ path: 'beta-shots/j19-feedback-ar-phone.png', fullPage: true });
  await page.evaluate(() => localStorage.setItem('cc.lang', 'en'));
  await page.goto('/feedback');
  await expectNoSidewaysScroll(page, 'feedback (en, phone)');

  watch.expectClean();
  watchPhone.expectClean();
  await phone.context.close();
  await stranger.context.close();
});

test('J19 Basic dentist with no free case (the owner sets 0): the basics are free, the details are locked with Upgrade, the words still work', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(600_000);
  // the patient engine is free for a few cases (3 by default, see J20); with 0 the details are Pro only, which is what this journey looks at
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
  const userId = await waitAccountLock(user.email);
  const url = await quickCase(page, 'Omar Basicpatient');
  const link = await pageDialog(page, { create: true });
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await rate(phone.page, link, { stars: 4, words: 'Very kind doctor', tick: true });
  void url;

  await page.goto('/feedback');
  const fb = page.getByTestId('feedback-page');
  await expect(fb.getByTestId('fb-average-value')).toHaveText('4.0 of 5', { timeout: 60_000 });
  await expect(fb.getByTestId('fb-average')).toContainText('from 1 rating');
  await expect(fb.getByTestId('fb-recent-value')).toHaveText('4.0 of 5');
  await expect(fb.getByTestId('fb-trend')).toContainText('Last 3 months');
  await expect(fb.getByTestId('fb-notes')).toContainText('Very kind doctor');
  // the details are a locked preview with Upgrade, never an empty hole
  await expect(fb.getByTestId('fb-locked')).toBeVisible();
  await expect(fb.getByTestId('fb-lock-upgrade')).toBeVisible();
  for (const id of ['fb-by-visit', 'fb-by-specialty', 'fb-by-casetype', 'fb-response', 'fb-warnings', 'fb-reviews']) await expect(fb.getByTestId(id), id).toHaveCount(0);
  await fb.screenshot({ path: 'beta-shots/j19-feedback-basic.png' });
  // the allowed words have a way to the portfolio for every plan (this dentist has none yet: it says so)
  await expect(fb.getByTestId('fb-note').getByTestId('fb-note-reason')).toContainText('Open your public portfolio');

  // the server agrees: no review counts for a Basic dentist
  const dentist = await api(request, user);
  expect(await (await dentist.get('/v1/patient-pages/insights/summary?since=0')).json()).toEqual({ pro: false, google: 0, facebook: 0 });
  // and the answer is locked text
  const rows = (await localSql('select box from patient_page_answers where owner_user_id = ?', [userId])).rows;
  expect(rows.length).toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(rows)).not.toMatch(/Very kind|Omar|Basicpatient/);
  watch.expectClean();
  await phone.context.close();
}
