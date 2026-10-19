import { mkdirSync } from 'node:fs';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { test, expect, signIn } from './support/test';
import { authPayload } from './fixtures/api';
import { issueDetail, issuesDrillData, issuesListData, issuesOverviewData } from '../src/features/admin/issues/fixture';

/**
 * Pictures of round 37 (docs/round-37-preview/): the problem reports. (1) the console Issues overview (PC 1280, English); (2) a group's drawer (PC 1280, English); (3) the request table
 * of Sync details (phone 390, Arabic); (4) Settings > Data > Privacy switch and (5) "Report a problem" (phone 390, English). Not part of the normal run: switch it on with
 *   ISSUES_PICTURES=1 npx playwright test -c e2e/issues-preview.config.ts
 * The app is the development server; the server's answers are made up in the browser (support/mockApi.ts and the Issues fixture); nothing leaves the machine.
 */
const on = process.env.ISSUES_PICTURES === '1';
const OUT = new URL('../../../docs/round-37-preview/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** The signed-in account is the owner, and the Issues endpoints answer with the made-up fixture. */
async function consoleMock(context: BrowserContext) {
  await context.route('**/v1/auth/**', async (route, request) => {
    const path = new URL(request.url()).pathname.replace(/^\/v1/, '');
    if (path === '/auth/login' || path === '/auth/refresh' || path === '/auth/register') {
      const payload = await authPayload();
      return json(route, { ...payload, user: { ...payload.user, role: 'owner' } });
    }
    return route.fallback();
  });
  await context.route('**/v1/admin/**', async (route, request) => {
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname.replace(/^\/v1/, ''));
    if (path === '/admin/me') return json(route, { user: { id: 'owner-1', name: 'Owner', email: 'owner@example.test', phone: '+201000000001', role: 'owner' }, role: 'owner', permissions: ['overview.view', 'team.manage', 'audit.view'], mfa: { enabled: true } });
    if (path === '/admin/issues') return json(route, issuesListData());
    if (path === '/admin/issues/overview') return json(route, issuesOverviewData());
    if (path === '/admin/issues/drill') return json(route, issuesDrillData());
    if (path.startsWith('/admin/issues/')) return json(route, issueDetail(path.slice('/admin/issues/'.length)));
    return route.fallback();
  });
}

const setup = async (page: Page, context: BrowserContext, lang: string, theme: string, viewport: { width: number; height: number }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addInitScript(({ l, th }) => {
    localStorage.setItem('cc.lang', l);
    localStorage.setItem('cc.theme', th);
  }, { l: lang, th: theme });
  await page.setViewportSize(viewport);
};
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

test('console Issues overview (PC 1280, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ISSUES_PICTURES=1');
  void api;
  await consoleMock(context);
  await setup(page, context, 'en', 'light', { width: 1280, height: 1000 });
  await signIn(page);
  await page.goto('/admin/issues');
  await expect(page.locator('[data-issues="worst-sentence"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-group="sync.slow.send"]')).toBeVisible();
  await page.waitForTimeout(800);
  await noSideways(page);
  await page.screenshot({ path: `${OUT}console-issues-overview-pc-1280-en.png`, fullPage: true });
});

test('a group drawer (PC 1280, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ISSUES_PICTURES=1');
  void api;
  await consoleMock(context);
  await setup(page, context, 'en', 'light', { width: 1280, height: 1000 });
  await signIn(page);
  await page.goto('/admin/issues?g=sync.failed.timeout_drive');
  await expect(page.locator('[data-issues="example"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-request-row]').first()).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}console-issues-drawer-pc-1280-en.png` });
});

test('Sync details request table (phone 390, Arabic)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ISSUES_PICTURES=1');
  void api;
  await setup(page, context, 'ar', 'light', { width: 390, height: 844 });
  await signIn(page);
  await page.goto('/settings/sync');
  await expect(page.locator('[data-sync-details]')).toBeVisible({ timeout: 30_000 });
  // a pass with the requests the sync made, set in the app's own store
  await page.evaluate(`(async () => {
    const { useDrive } = await import('/src/features/drive/store.ts');
    const at = Date.now() - 90000;
    const req = (kind, ms, status, reason, extra) => ({ kind, ms, status, reason, stage: 'send', at: 100, ...extra });
    useDrive.setState({ passes: [{
      id: 7, startedAt: at, why: 'timer', manual: false, quiet: false, outcome: 'ok', errorKind: null, lockWaitMs: 0, totalMs: 41200,
      stages: [{ stage: 'token', ms: 420, ok: true, requests: 1, slowest: null }, { stage: 'folder', ms: 1800, ok: true, requests: 2, slowest: null }, { stage: 'send', ms: 38100, ok: true, requests: 6, slowest: null, casesSent: 1 }],
      requests: 9, slowest: null, restored: 0, casesSent: 1, photosSent: 2,
      requestList: [
        req('upload', 30000, null, 'timed_out', { failure: 'timeout', bytes: 1840000, retried: 'timed_out' }),
        req('upload', 4200, 503, 'google_problem', { bytes: 1840000, retried: 'google_problem' }),
        req('upload', 2100, 429, 'rate_limited', { bytes: 1840000 }),
        req('server', 380, 422, 'refused', { code: 'validation_failed', bytes: 640 }),
        req('upload', 3200, 200, 'ok', { bytes: 1840000 }),
        req('list', 1900, 200, 'ok', { stage: 'look' }),
        req('details', 220, 200, 'ok', { stage: 'look' }),
        req('token', 420, 200, 'ok', { stage: 'token' }),
      ],
      retries: [{ kind: 'upload', reason: 'google_problem', count: 2, waitMs: 3000 }],
    }] });
    return true;
  })()`);
  const pass = page.locator('[data-pass="7"]');
  await expect(pass).toBeVisible();
  await expect(pass.locator('[data-request-row]').first()).toBeVisible();
  await pass.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await noSideways(page);
  await pass.screenshot({ path: `${OUT}sync-details-requests-phone-390-ar.png` });
});

test('Settings > Data > Privacy switch, and Report a problem (phone 390, English)', async ({ page, context, api }) => {
  test.skip(!on, 'only when ISSUES_PICTURES=1');
  void api;
  await setup(page, context, 'en', 'light', { width: 390, height: 844 });
  await signIn(page);
  await page.goto('/settings/data');
  const privacy = page.locator('[data-testid="settings-issue-reports"]');
  await expect(privacy).toBeVisible({ timeout: 30_000 });
  await privacy.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await noSideways(page);
  await privacy.screenshot({ path: `${OUT}settings-privacy-switch-phone-390-en.png` });

  const card = page.locator('[data-testid="settings-report-problem"]');
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button', { name: 'Report a problem' }).click();
  const dialog = page.locator('[data-testid="report-problem-dialog"]');
  await expect(dialog).toBeVisible();
  await page.locator('#report-problem-note').fill('The photos did not upload after I closed the case');
  await page.waitForTimeout(700);
  await noSideways(page);
  await page.screenshot({ path: `${OUT}report-a-problem-phone-390-en.png` });
});
