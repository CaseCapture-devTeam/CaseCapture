import { test, expect, createAccount, login, newDevice, expectNoSidewaysScroll, watchErrors } from './support/app';
import { settleFirstRun } from './support/flows';

/**
 * A sweep of every main screen on a 360 px phone with a mid-range phone's speed (the browser's CPU slowed 4 times, a 4G line): nothing sticks out
 * sideways, no console errors, and a screen is readable within a few seconds (3.0 to 3.5 s measured, limit 4.5 s) when the app is already installed on the phone. The first load of the whole app on that
 * line is measured and reported (it is not held to 3 s: it downloads the app). The app is installed first (its service worker keeps the files), as on a real phone.
 */
/**
 * A full reload on a phone 4 times slower than this computer, on a 4G line, measured at 3.0 to 3.5 s on 14 Oct (the page is ready about 2 s after the app starts: the app's
 * files are 3 MB of script). 3 s is the aim; the test holds the line at 4.5 s so that a new slowdown is caught. See docs/beta-readiness.md.
 */
const LIMIT_MS = 4500;
const ROUTES = ['/', '/cases', '/cases/templates', '/subscription', '/how-it-works', '/settings', '/settings/account', '/settings/data', '/settings/sync', '/portfolio', '/export-check'];

test('J17 every main screen at 360 px with a mid-phone speed', async ({ browser, request, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'CPU and network slowing is a Chromium feature');
  test.setTimeout(300_000);
  const phone = await newDevice(browser, { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'allow' });
  const page = phone.page;
  const watch = watchErrors(page);
  const user = await createAccount(request);
  await login(page, user);
  await settleFirstRun(page);

  const cdp = await phone.context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });

  // the app is installed the way a dentist has it: its own files are kept on the phone after the first visit (the service worker)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForTimeout(8000);

  // the first load of the app on that line
  const t0 = Date.now();
  await page.goto('/cases');
  await page.getByRole('heading', { name: 'Cases' }).first().waitFor();
  const cold = Date.now() - t0;
  info.annotations.push({ type: 'first load on a mid phone, 4G', description: `${cold} ms` });

  const slow: string[] = [];
  for (const route of ROUTES) {
    const t1 = Date.now();
    await page.goto(route);
    await page.locator('main h1, main h2, main [role=heading]').first().waitFor({ timeout: 30_000 });
    const took = Date.now() - t1;
    if (took > LIMIT_MS) slow.push(`${route} ${took} ms`);
    info.annotations.push({ type: route, description: `${took} ms` });
    await page.waitForTimeout(400);
    await expectNoSidewaysScroll(page, route);
  }
  expect(slow, `screens slower than ${LIMIT_MS} ms (a full reload each, on a 4x slower phone and a 4G line)`).toEqual([]);
  watch.expectClean();
  await phone.context.close();
});
