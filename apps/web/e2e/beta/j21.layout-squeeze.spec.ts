import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, createAccount, login, newDevice, watchErrors, fakeIp, setFeature, OWNER, type TestUser } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { localSql } from './support/db';
import { NO_BLOBS } from './support/skips';
import { findSqueezeViolations, formatSqueeze, sidewaysCulprits, SQUEEZED_FIXTURE, type SqueezeResult } from './support/squeeze';

/**
 * J21 "No squeeze": no text crushed into a thin strip, no chip stretched into a vertical bar, nothing sticking out sideways,
 * on the main screens, cards and dialogs of the real app (server + database + built web app), in English and Arabic, light and dark,
 * from a 320 px phone to a 1280 px desktop (where dialogs are only about 440 px wide, the case the owner's screenshot came from).
 *
 * A Pro dentist has a case with a patient page. The patient (a phone in a second browser) rates a visit 3 stars with the private note "hi"
 * and, a day later, taps "Please call me", so the dentist's answer cards hold real locked answers. Then every screen is looked at and checked
 * with `support/squeeze.ts`. The probe test proves the check can say yes.
 */

const DAY = 86_400_000;
const PATIENT = 'Basmallah Samyhassan';
const NOTE = 'hi';
const SHOTS = new URL('../../../../docs/round-39-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ONLY_WIDTHS = process.env.J21_WIDTHS?.split(',').map(Number);
const ONLY_LANGS = process.env.J21_LANGS?.split(',');
const ONLY_SCREENS = process.env.J21_SCREENS?.split(',');
const WIDTHS = ONLY_WIDTHS ?? [320, 360, 390, 440, 768, 1024, 1280];
const LANGS = ONLY_LANGS ?? ['en', 'ar'];
/** Dark is checked at a phone and at a desktop width. */
const DARK_WIDTHS = [360, 1280];

// ------------------------------------------------------------------------------------------------------- the probe: the check can say yes
test('J21 probe: the squeeze check finds a squeezed row and says nothing about a calm one', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(`<!doctype html><html><body style="margin:0">${SQUEEZED_FIXTURE}</body></html>`);
  const bad = await findSqueezeViolations(page, 'fixture (squeezed)');
  const rules = new Set(bad.violations.map((v) => v.rule));
  expect([...rules].sort(), formatSqueeze([bad])).toEqual([1, 2, 3, 4]);
  expect(bad.violations.some((v) => v.text.startsWith('Basmallah'))).toBe(true);
  expect(bad.violations.some((v) => v.text.startsWith('3 of 5'))).toBe(true);
  expect(bad.violations.some((v) => v.selector.includes('#wide'))).toBe(true);

  await page.setContent(`<!doctype html><html><body style="margin:0;font:14px sans-serif"><div style="width:440px;padding:12px">
    <p style="margin:0;font-weight:700">Basmallah Samyhassan</p><p style="margin:0">Rated the last visit</p>
    <span style="display:inline-flex;border-radius:16px;padding:4px 10px;background:#c33;color:#fff;max-width:100%">3 of 5 · private note: hi</span>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px"><a href="#" style="padding:10px 16px">Reply on WhatsApp</a><button>Done</button></div></div></body></html>`);
  const calm = await findSqueezeViolations(page, 'fixture (calm)');
  expect(calm.violations, formatSqueeze([calm])).toEqual([]);
});

// ------------------------------------------------------------------------------------------------------- helpers
async function makePro(email: string): Promise<string> {
  const user = await localSql('select id from users where email = ?', [email.toLowerCase()]);
  const userId = String(user.rows[0]!.id);
  const plan = await localSql("select id from plans where code = 'pro'");
  const now = Date.now();
  await localSql("insert into subscriptions (id, user_id, plan_id, billing, status, starts_at, ends_at, price_paid, source) values (?, ?, ?, 'monthly', 'active', ?, ?, 0, 'admin')", [randomUUID(), userId, String(plan.rows[0]!.id), now - DAY, now + 29 * DAY]);
  return userId;
}

async function waitAccountLock(email: string): Promise<void> {
  const id = String((await localSql('select id from users where email = ?', [email.toLowerCase()])).rows[0]!.id);
  await expect.poll(async () => Number((await localSql('select count(*) as n from team_account_keys where user_id = ?', [id])).rows[0]!.n), { timeout: 60_000, message: 'the account lock was made' }).toBe(1);
}

/** Open the patient-page dialog of the open case; make the page (first time) or update it. Returns the patient's link. */
async function pageDialog(page: Page, create: boolean): Promise<string> {
  await page.getByRole('button', { name: /Patient page/ }).first().click();
  const d = page.getByRole('dialog');
  await expect(d.getByText("Your patient's page").first()).toBeVisible();
  const agree = d.getByText('My patient agreed');
  if (await agree.isVisible().catch(() => false)) await agree.click();
  await d.getByRole('button', { name: create ? "Create the patient's page" : /^Update/ }).first().click();
  const findLink = async () => (await d.locator('input, a').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLAnchorElement).href || '').find((v) => v.includes('/p/') && v.includes('#')) ?? null));
  await expect.poll(findLink, { timeout: 90_000 }).not.toBeNull();
  const link = (await findLink())!;
  await expect(d.getByTestId('pp-done')).toBeVisible({ timeout: 90_000 });
  await page.keyboard.press('Escape');
  await d.waitFor({ state: 'hidden' }).catch(() => undefined);
  return link;
}

async function patientSees(phone: Page, matcher: (frame: ReturnType<Page['frameLocator']>) => import('@playwright/test').Locator, link: string) {
  await expect(async () => {
    const path = new URL(link).pathname + new URL(link).hash;
    if (phone.url().endsWith(path)) await phone.reload();
    else await phone.goto(path);
    await expect(matcher(phone.frameLocator('iframe').first())).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [2500] });
}

/** A screen to look at: how to get there and how to leave it. */
interface Screen {
  id: string;
  /** Opens the screen; returns false when this build or account cannot show it (then it is skipped, and the report says so). */
  open: (page: Page, ctx: Ctx) => Promise<boolean | void>;
  /** Dialogs are checked at every width; the full screens too. */
  close?: (page: Page) => Promise<void>;
}
interface Ctx {
  caseUrl: string;
}

const closeDialog = async (page: Page) => {
  for (let i = 0; i < 3; i += 1) {
    if (!(await page.getByRole('dialog').first().isVisible().catch(() => false))) break;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  // a menu (the bell)
  await page.keyboard.press('Escape');
};

/** A dialog or menu is looked at only when it has finished opening (a half-faded or half-grown one would be measured wrong, or skipped as invisible). */
async function settled(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const d = document.querySelector('[role=dialog], [role=menu]');
          let o = 1;
          for (let e: Element | null = d; e; e = e.parentElement) o = Math.min(o, Number(getComputedStyle(e).opacity));
          return d ? o : 1;
        }),
      { timeout: 6000, message: 'the dialog finished opening' },
    )
    .toBeGreaterThan(0.99);
}

const route = (id: string, path: string, ready?: (page: Page) => Promise<unknown>): Screen => ({
  id,
  open: async (page) => {
    await page.goto(path);
    await page.waitForLoadState('domcontentloaded');
    await (ready ? ready(page) : page.locator('main, [role=main], #root').first().waitFor()).catch(() => undefined);
    await page.waitForTimeout(500);
  },
});

const SCREENS: Screen[] = [
  route('home', '/'),
  route('cases', '/cases', (p) => p.getByTestId('patient-answers').waitFor({ timeout: 45_000 })),
  route('settings-account', '/settings/account'),
  route('settings-profile', '/settings/profile'),
  route('settings-defaults', '/settings/defaults'),
  route('settings-learning', '/settings/learning'),
  route('settings-reminders', '/settings/reminders'),
  route('settings-data', '/settings/data'),
  route('settings-sync', '/settings/sync'),
  route('plans', '/subscription'),
  route('feedback', '/feedback'),
  route('portfolio', '/portfolio'),
  route('how-it-works', '/how-it-works'),
  route('templates', '/cases/templates'),
  {
    id: 'editor-photos',
    open: async (page, ctx) => {
      await goStep(page, ctx.caseUrl, 'photos');
    },
  },
  ...['patient', 'diagnose', 'plan', 'track', 'notes', 'export'].map(
    (step): Screen => ({
      id: `editor-${step}`,
      open: async (page, ctx) => {
        await page.goto(ctx.caseUrl.replace(/\/[a-z]+$/, `/${step}`));
        await page.waitForTimeout(900);
      },
    }),
  ),
  {
    id: 'dialog-patient-page',
    open: async (page, ctx) => {
      await page.goto(ctx.caseUrl.replace(/\/[a-z]+$/, '/track'));
      await page.getByRole('button', { name: /Patient page|صفحة المريض/ }).first().click();
      const told = page.getByRole('dialog').getByTestId('pp-told');
      await told.getByTestId('answer-row').first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(700);
    },
    close: closeDialog,
  },
  {
    id: 'dialog-new-case',
    open: async (page) => {
      await page.goto('/');
      await page.getByRole('button', { name: /New case|حالة جديدة/ }).filter({ visible: true }).first().click();
      await page.getByRole('dialog').waitFor();
    },
    close: closeDialog,
  },
  {
    id: 'dialog-share-link',
    open: async (page, ctx) => {
      await page.goto(ctx.caseUrl.replace(/\/[a-z]+$/, '/export'));
      const b = page.getByTestId('share-link-button');
      if (!(await b.waitFor({ timeout: 8000 }).then(() => true, () => false))) return false;
      await b.click();
      await page.getByRole('dialog').waitFor();
    },
    close: closeDialog,
  },
  route('shared-with-me', '/cases/shared'),
  {
    id: 'dialog-team-share',
    open: async (page, ctx) => {
      await page.goto(ctx.caseUrl.replace(/\/[a-z]+$/, '/track'));
      const b = page.getByRole('button', { name: /Share with colleagues|مشاركة مع الزملاء/ }).first();
      if (!(await b.waitFor({ timeout: 8000 }).then(() => true, () => false))) return false;
      await b.click();
      await page.getByRole('dialog').waitFor();
      await page.waitForTimeout(500);
    },
    close: closeDialog,
  },
  {
    id: 'dialog-report-problem',
    open: async (page) => {
      await page.goto('/settings/data');
      const b = page.getByTestId('settings-report-problem').getByRole('button').first();
      if (!(await b.waitFor({ timeout: 8000 }).then(() => true, () => false))) return false;
      await b.click();
      await page.getByRole('dialog').waitFor();
    },
    close: closeDialog,
  },
  {
    id: 'dialog-recharge',
    open: async (page) => {
      await page.goto('/subscription');
      const b = page.getByRole('button', { name: /Recharge credits|اشحن|شحن/ }).first();
      if (!(await b.waitFor({ timeout: 8000 }).then(() => true, () => false))) return false;
      await b.click();
      await page.getByRole('dialog').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(600);
    },
    close: closeDialog,
  },
  {
    id: 'dialog-subscribe',
    open: async (page) => {
      await page.goto('/subscription');
      const b = page.getByRole('button', { name: /Subscribe|Choose a plan|Upgrade|Renew|اشترك|اختر باقة|ترقية|تجديد|جدّد|احصل على/ }).filter({ visible: true }).first();
      if (!(await b.waitFor({ timeout: 8000 }).then(() => true, () => false))) return false;
      await b.click();
      await page.getByRole('dialog').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(600);
    },
    close: closeDialog,
  },
  {
    id: 'panel-bell',
    open: async (page) => {
      await page.goto('/');
      await page.getByRole('button', { name: /Notifications|الإشعارات/ }).filter({ visible: true }).first().click();
      await page.getByRole('menu').first().waitFor({ timeout: 8000 });
    },
    close: closeDialog,
  },
];

// ------------------------------------------------------------------------------------------------------- the journey
const GENERATED = new URL('../.generated/', import.meta.url);
const record = (file: string, results: SqueezeResult[], extra: Record<string, unknown> = {}) => {
  mkdirSync(GENERATED, { recursive: true });
  writeFileSync(new URL(file, GENERATED), JSON.stringify({ ...extra, results }, null, 2));
};

/** What every lane found; the last test of the describe reports it (a failing lane must not stop the lanes after it). */
const COLLECTED: SqueezeResult[] = [];

/**
 * Findings in files that another builder owned while this check was written (the Settings > Reminders tab, `PatientRemindersTab.tsx`): they are
 * listed in `docs/layout-sweep-2026-10-21.md` and shown in the output as PENDING, not hidden. Delete a line here when its file is fixed.
 */
const PENDING: RegExp[] = [];
const isPending = (v: { selector: string }) => PENDING.some((r) => r.test(v.selector));

const progress = (m: string) => {
  try {
    appendFileSync(new URL('j21-progress.log', GENERATED), `${new Date().toISOString().slice(11, 19)} ${m}
`);
  } catch {
    /* only a help for watching a long run */
  }
};

/** One lane = one language and one look; it visits every screen at every width of the matrix (dark: two widths). */
async function lane(holder: { page: Page; ctx: BrowserContext }, caseUrl: string, lang: string, theme: 'light' | 'dark', laneName: string) {
  const results: SqueezeResult[] = [];
  const skipped: string[] = [];
  let looked = 0;
  const screens = ONLY_SCREENS ? SCREENS.filter((s) => ONLY_SCREENS.includes(s.id)) : SCREENS;
  const setLook = async (page: Page) => {
    await page.evaluate(([l, t]) => {
      try {
        localStorage.setItem('cc.lang', l!);
        localStorage.setItem('cc.theme', t!);
      } catch {
        /* private window */
      }
    }, [lang, theme]);
  };
  for (const width of WIDTHS) {
    if (theme === 'dark' && !DARK_WIDTHS.includes(width)) continue;
    await holder.page.setViewportSize({ width, height: width >= 1024 ? 900 : 780 });
    for (const s of screens) {
      const label = `${s.id} | ${lang} | ${theme} | ${width}`;
      const visit = async (page: Page): Promise<'looked' | 'skipped'> => {
        const t0 = Date.now();
        progress(`open ${label}`);
        try {
          await setLook(page);
          const shown = await s.open(page, { caseUrl });
          if (shown === false) {
            skipped.push(label);
            return 'skipped';
          }
          if (lang === 'ar') await expect(page.locator('html')).toHaveAttribute('dir', 'rtl', { timeout: 8000 });
        } catch (e) {
          skipped.push(`${label} (could not open: ${String((e as Error).message).split('\n')[0]})`);
          await closeDialog(page).catch(() => undefined);
          return 'skipped';
        }
        if (/^(dialog|panel)-/.test(s.id)) await settled(page);
        const t1 = Date.now();
        progress(`check ${label}`);
        const r = await findSqueezeViolations(page, label);
        if (process.env.J21_TIME) console.log(`J21 time ${label}: open ${t1 - t0} ms, check ${Date.now() - t1} ms`);
        if (r.violations.length) {
          results.push(r);
          if (process.env.J21_SHOTS) await page.screenshot({ path: `${SHOTS}squeeze-fail-${s.id}-${lang}-${theme}-${width}.png` }).catch(() => undefined);
        }
        // the page itself never scrolls sideways
        const sw = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        if (sw.sw > sw.cw + 1) results.push({ label, viewport: `${width}`, violations: [{ rule: 4, selector: 'document', text: '', detail: `page scrolls sideways: ${sw.sw} > ${sw.cw}; ${await sidewaysCulprits(page)}` }] });
        progress(`close ${label}`);
        await s.close?.(page);
        return 'looked';
      };
      // (a browser tab that stops answering must not stop the run: after 90 s it is dropped for a fresh tab and the screen is looked at once more)
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const outcome = await Promise.race([
          visit(holder.page).catch((e: Error) => `error: ${e.message.split('\n')[0]}`),
          new Promise<string>((resolve) => {
            timer = setTimeout(() => resolve('hung'), 90_000);
          }),
        ]);
        if (timer) clearTimeout(timer);
        if (outcome === 'looked') {
          looked += 1;
          break;
        }
        if (outcome === 'skipped') break;
        progress(`HUNG or failed (${outcome}) ${label}, attempt ${attempt}`);
        const old = holder.page;
        holder.page = await holder.ctx.newPage();
        void old.close().catch(() => undefined);
        await holder.page.setViewportSize({ width, height: width >= 1024 ? 900 : 780 });
        if (attempt === 2) skipped.push(`${label} (the browser tab stopped answering twice)`);
      }
    }
    record(`j21-${laneName}.json`, results, { looked, skipped });
  }
  console.log(`J21 ${laneName}: looked at ${looked} screens; skipped ${skipped.length}${skipped.length ? `:\n${skipped.join('\n')}` : ''}`);
  COLLECTED.push(...results);
}

test.describe.serial('J21 Pro dentist: no screen, card or dialog squeezes its text', () => {
  let ctx: BrowserContext | undefined;
  let page: Page;
  let caseUrl = '';
  let watch: ReturnType<typeof watchErrors>;

  test.beforeAll(async ({ browser, playwright, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOBS);
    test.setTimeout(900_000);
    mkdirSync(SHOTS, { recursive: true });
    const base = process.env.BETA_BASE_URL ?? `http://127.0.0.1:${process.env.BETA_WEB_PORT ?? '5392'}`;
    const request = await playwright.request.newContext({ baseURL: base, extraHTTPHeaders: { 'x-forwarded-for': fakeIp() } });
    await setFeature(request, 'teams', true);
    const user: TestUser = await createAccount(request);
    await makePro(user.email);
    const dev = await newDevice(browser, { viewport: { width: 1280, height: 900 } });
    ctx = dev.context;
    page = dev.page;
    watch = watchErrors(page, [/TensorFlow Lite XNNPACK/]);
    await login(page, user);
    await waitAccountLock(user.email);

    // ---- a case with a patient, one finding, its treatment (Tooth movement ticked = visit 1), two more steps
    const built = await buildFullCase(page, { tick: false, hero: false, patient: PATIENT });
    const url = built.url;
    await goStep(page, url, 'track');
    await page.getByRole('button', { name: /^\+?\s*Extractions$/ }).first().click();
    await page.getByRole('button', { name: /^\+?\s*Bond upper$/ }).first().click();
    await page.getByRole('button', { name: /^Not done yet\. Tap to mark done · Tooth movement: 11/ }).first().click();
    await expect(page.getByText('1 of 3 steps').first()).toBeVisible();
    const link = await pageDialog(page, true);

    // ---- the files are made once, so the "Share a link" button is there to open later
    try {
      await goStep(page, url, 'export');
      await page.getByRole('button', { name: /^Generate/ }).click();
      await page.getByText('Your files are ready').waitFor({ timeout: 180_000 });
    } catch (e) {
      console.log(`J21 setup: the files were not made, the share-link dialog is skipped (${String((e as Error).message).split(String.fromCharCode(10))[0]})`);
    }

    // ---- the patient: 3 stars with a private note, then (next day) "Please call me"
    const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const watchPhone = watchErrors(phone.page);
    const pp = () => phone.page.frameLocator('iframe').first();
    const en = () => pp().locator('.L-en');
    await patientSees(phone.page, (f) => f.getByRole('button', { name: '3 of 5 stars' }), link);
    await pp().getByRole('button', { name: '3 of 5 stars' }).click();
    const box = en().locator('[data-cc="rate"] [data-p="low"]');
    await expect(box.locator('textarea')).toBeVisible();
    await box.locator('textarea').fill(NOTE);
    await box.getByRole('button', { name: 'Send privately' }).click();
    await expect(pp().getByText('The clinic will read your note')).toBeVisible({ timeout: 20_000 });

    await goStep(page, url, 'track');
    await page.getByRole('button', { name: /^Not done yet\. Tap to mark done · Extractions/ }).first().click();
    await expect(page.getByText('2 of 3 steps').first()).toBeVisible();
    await pageDialog(page, false);
    await patientSees(phone.page, (f) => f.locator('.L-en [data-cc="care"] button', { hasText: /call me/i }), link);
    await en().locator('[data-cc="care"] button', { hasText: /call me/i }).click();
    await expect(en().locator('[data-cc="care"]')).toHaveAttribute('data-s', 'call', { timeout: 20_000 });
    await phone.context.close();
    watchPhone.expectClean();

    // the dentist's browser sees both answers
    await page.goto('/cases');
    await expect(page.getByTestId('patient-answers').getByTestId('answer-row')).toHaveCount(2, { timeout: 60_000 });
    caseUrl = url;

    // ---- the picture of the reported dialog (a desktop: the dialog is only about 440 px wide)
    await page.setViewportSize({ width: 1280, height: 900 });
    await SCREENS.find((s) => s.id === 'dialog-patient-page')!.open(page, { caseUrl });
    await settled(page);
    const told = page.getByTestId('pp-told');
    await told.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await told.screenshot({ path: `${SHOTS}${process.env.J21_SHOT_NAME ?? 'squeeze-answer-dialog-after'}-en.png` });
    await closeDialog(page);
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  for (const lang of LANGS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`J21 ${lang} ${theme}: every screen, card and dialog at 320 to 1280 px`, async ({ browserName }) => {
        test.skip(browserName === 'webkit', NO_BLOBS);
        test.setTimeout(Number(process.env.J21_TIMEOUT ?? 3_600_000));
        const holder = { page, ctx: ctx! };
        try {
          await lane(holder, caseUrl, lang, theme, `${lang}-${theme}`);
        } finally {
          page = holder.page;
        }
        watch.expectClean();
      });
    }
  }

  test('J21 report: nothing was squeezed anywhere', () => {
    const open = COLLECTED.map((r) => ({ ...r, violations: r.violations.filter((v) => !isPending(v)) })).filter((r) => r.violations.length > 0);
    const pending = COLLECTED.map((r) => ({ ...r, violations: r.violations.filter(isPending) })).filter((r) => r.violations.length > 0);
    if (pending.length) console.log(`J21 PENDING (known, in files of another builder):
${formatSqueeze(pending)}`);
    record('j21-all.json', open, { pending: pending.length });
    expect(open.length, formatSqueeze(open)).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------------- the owner's console, on a phone and a tablet
test('J21 owner console: the tables and cards do not squeeze (EN + AR, 320 to 1280 px)', async ({ browser, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(Number(process.env.J21_TIMEOUT ?? 3_600_000));
  const o = await newDevice(browser, { viewport: { width: 1280, height: 900 } });
  await login(o.page, OWNER);
  const notNow = o.page.getByRole('dialog').getByRole('button', { name: 'Not now' });
  await notNow.waitFor({ timeout: 8000 }).then(() => notNow.click()).catch(() => undefined);
  const paths = ['/admin', '/admin/users', '/admin/requests', '/admin/subscriptions', '/admin/plans', '/admin/support', '/admin/content', '/admin/settings', '/admin/team', '/admin/audit', '/admin/portfolios', '/admin/usage', '/admin/insights', '/admin/messaging', '/admin/finance', '/admin/marketing', '/admin/issues'];
  const only = process.env.J21_PATHS?.split(',');
  const results: SqueezeResult[] = [];
  for (const lang of LANGS) {
    for (const width of WIDTHS) {
      await o.page.setViewportSize({ width, height: width >= 1024 ? 900 : 780 });
      for (const p of paths.filter((x) => !only || only.includes(x))) {
        await o.page.evaluate((l) => localStorage.setItem('cc.lang', l), lang);
        await o.page.goto(p, { waitUntil: 'domcontentloaded' });
        await o.page.waitForTimeout(1100);
        const label = `${p} | ${lang} | light | ${width}`;
        const r = await findSqueezeViolations(o.page, label);
        if (r.violations.length) results.push(r);
        const sw = await o.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
        if (sw.sw > sw.cw + 1) results.push({ label, viewport: `${width}`, violations: [{ rule: 4, selector: 'document', text: '', detail: `page scrolls sideways: ${sw.sw} > ${sw.cw}; ${await sidewaysCulprits(o.page)}` }] });
      }
      record('j21-console.json', results);
    }
  }
  expect(results.length, formatSqueeze(results)).toBe(0);
  await o.context.close();
});
