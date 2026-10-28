import type { Page } from '@playwright/test';
import { test, expect } from './support/test';
import { KEY, LINK_ID, PASS, TEAM_ID, frameFromOtherSite, routeServer, sealedBody, storageBrowser } from './support/appLink';

/**
 * The "link for another app" (VERSION 2: /e/<link>#<key>, only for the dentist's own signed-in devices, no PIN) in the real build, framed by a page on ANOTHER SITE, the way a clinic system
 * would show it. The server's answers come from inside the browser (the sign-in cookie's route wants the X-CC-Auth header; the link's routes want the owner's access pass and answer anybody
 * else with the one 404), the case is a made-up one sealed here exactly the way the app seals it.
 *
 * What it proves in a real engine, inside a cross-site frame: the case opens as the shared case PAGE (a frame inside the frame) with edit buttons; a tick leaves as one sealed entry with the
 * owner's pass; a device that is not signed in is told to sign in (the button opens the sign-in as a page of its own); a browser that must ask for storage access shows ONE button and works after
 * the tap; one that can never allow it ends in "open in my CaseCapture app"; another account sees "does not open on this account"; the key is in no address; a phone whose app needs
 * longer than 12 seconds to start is NOT thrown back to the start (the blank box of the first test).
 */

const inner = (page: Page) => page.frameLocator('iframe[title="case"]').frameLocator('iframe[data-frame]');
const outer = (page: Page) => page.frameLocator('iframe[title="case"]');

test.describe('the link for another app, framed by another site (real browser)', () => {
  test('the owner\'s device: the case opens as the shared case page with edit buttons; a tick leaves as one sealed entry with the pass; the key is in no address', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const view = inner(page);
    await expect(view.locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
    // no PIN, no team page
    await expect(outer(page).getByTestId('link-pin')).toHaveCount(0);
    await expect(outer(page).getByTestId('team-header')).toHaveCount(0);
    const ticks = view.locator('[data-ed="tick"]');
    await expect(ticks.first()).toBeVisible();
    expect(await ticks.count()).toBe(3);
    await expect(view.locator('[data-ed="plan"]')).toHaveCount(1);

    await ticks.first().click();
    await expect.poll(() => net.entries.length, { timeout: 40_000 }).toBe(1);
    const sent = net.entries[0]!;
    expect(sent.headers.authorization).toBe(`Bearer ${PASS}`);
    expect(sent.headers['x-link-token']).toBeUndefined();
    const body = JSON.parse(sent.body!) as { kind: string; data: string };
    expect(body.kind).toBe('step');
    // sealed: nothing of the case in the clear
    expect(sent.body).not.toContain('Access cavity');
    expect(sent.body).not.toContain('Zainab');
    await expect(outer(page).getByText(/Marked done/)).toBeVisible({ timeout: 20_000 });
    await expect(outer(page).getByRole('button', { name: 'Undo' })).toBeVisible();

    // the sign-in cookie's route was called with the header only our own app sends; the key is in no address anywhere
    expect(net.seen.find((s) => s.url === '/v1/auth/refresh')!.headers['x-cc-auth']).toBe('1');
    for (const s of net.seen) expect(s.url).not.toContain(KEY);
  });

  test('a device that is not signed in is told to sign in first; the button opens the sign-in as a page of its own; one tap later the case opens', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody(), null);
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-signin')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('Sign in to CaseCapture on this device first');
    const opened = context.waitForEvent('page');
    await frame.getByTestId('link-signin').click();
    const popup = await opened;
    expect(new URL(popup.url()).pathname).toBe('/login');
    await popup.close();
    net.signedAs = 'owner';
    // Firefox fires visibilitychange when the popup closes, which makes the page retry on its own.
    // Wait for the case to open; if it does not, click the manual retry button.
    const caseShown = inner(page).locator('body');
    const retryButton = frame.getByTestId('link-signin-again');
    const patientName = caseShown.filter({ hasText: 'Zainab E2E Patient' });
    await expect(patientName.or(retryButton)).toBeVisible({ timeout: 40_000 });
    if (await retryButton.isVisible()) {
      await retryButton.click();
      await expect(caseShown).toContainText('Zainab E2E Patient', { timeout: 40_000 });
    }
  });

  test('a browser that asks first: ONE button, the tap asks the browser, then the case opens', async ({ page, context, baseURL }) => {
    const net = await routeServer(context, await sealedBody(), null);
    const browser = await storageBrowser(context, 'asks');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-storage')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('Continue with your CaseCapture account');
    expect(browser.asked()).toBe(0); // never asked without a tap
    // the cookie reaches the frame once the person agreed
    net.signedAs = 'owner';
    await frame.getByTestId('link-storage').click();
    await expect.poll(() => browser.asked()).toBe(1);
    await expect(inner(page).locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
  });

  test('an app\'s own browser that can never allow it ends in "open in my CaseCapture app", which opens the case as a page of its own', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody(), null);
    await storageBrowser(context, 'none');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.getByTestId('link-open-in-app')).toBeVisible({ timeout: 40_000 });
    await expect(frame.locator('body')).toContainText('This app cannot show your CaseCapture inside it');
    const opened = context.waitForEvent('page');
    await frame.getByTestId('link-open-in-app').click();
    const popup = await opened;
    expect(new URL(popup.url()).pathname).toBe(`/cases/shared/${TEAM_ID}`);
    await popup.close();
  });

  test('a device signed in to ANOTHER account sees "does not open on this account" and nothing of the case', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody(), 'other');
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`);
    const frame = outer(page);
    await expect(frame.locator('body')).toContainText('does not open on this account', { timeout: 40_000 });
    await expect(frame.locator('body')).not.toContainText('Zainab');
    await expect(frame.locator('iframe[data-frame]')).toHaveCount(0);
  });

  test('in Arabic the page around and the page inside are right-to-left, and the buttons have Arabic names', async ({ page, context, baseURL }) => {
    await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}&lang=ar#${KEY}`);
    const view = inner(page);
    await expect(view.locator('body')).toContainText('Zainab E2E Patient', { timeout: 40_000 });
    await expect(view.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(view.locator('[data-ed="tick"]').first()).toHaveAttribute('aria-label', /^علّم كمنجز: /);
  });

  test('a phone whose app needs longer than 12 seconds to start is NOT thrown back to the start: the frame loads once and the case appears', async ({ page, context, baseURL }) => {
    test.setTimeout(150_000);
    await routeServer(context, await sealedBody());
    await storageBrowser(context, 'has-access');
    let documents = 0;
    let held = false;
    await frameFromOtherSite(page, context, `${baseURL}/e/${LINK_ID}?c=${TEAM_ID}#${KEY}`, async (url) => {
      if (url.pathname.startsWith('/e/')) documents += 1;
      // the app's main file arrives after 15 seconds (a slow phone): the old guard gave up at 12 s, dropped the cache and loaded the page again
      if (!held && /\/assets\/index\.js$/.test(url.pathname)) {
        held = true;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    });
    await expect(inner(page).locator('body')).toContainText('Zainab E2E Patient', { timeout: 90_000 });
    expect(documents).toBe(1);
  });
});
