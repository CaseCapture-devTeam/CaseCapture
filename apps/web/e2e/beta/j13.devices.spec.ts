import { test, expect, createAccount, login, newDevice, watchErrors } from './support/app';
import { settleFirstRun } from './support/flows';

/**
 * Two devices of one account (two browser contexts = two phones). The patient's cases stay on the device (or in the dentist's Google Drive: not
 * testable here), so what travels between devices through our server is the account: the practice answers, the credits, the notifications. The
 * instant mirror (Cloudflare live line) cannot run on the local Node server (the WebSocket answers 503): the app falls back to its pulse, and
 * that is what is checked: an edit on one device shows on the other within the pulse.
 */
test('J13 two devices of one account: an edit on one appears on the other', async ({ browser, request }) => {
  test.setTimeout(240_000);
  const user = await createAccount(request);
  const a = await newDevice(browser);
  const b = await newDevice(browser);
  const errA = watchErrors(a.page);
  const errB = watchErrors(b.page);
  await login(a.page, user);
  await login(b.page, user);
  await settleFirstRun(a.page);

  // device B is open on Settings > Account; device A saves the practice answers there
  await b.page.goto('/settings/account');
  await expect(b.page.locator('#ac-city')).toBeVisible({ timeout: 30_000 });
  await a.page.goto('/settings/account');
  await a.page.locator('#ac-city').fill('Nasr City');
  await a.page.locator('#ac-spec').selectOption('ortho');
  await a.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(a.page.getByText(/Saved|saved/).first()).toBeVisible({ timeout: 15_000 });

  // device B catches up by itself (its next pulse), with no reload
  await expect(b.page.locator('#ac-city')).toHaveValue('Nasr City', { timeout: 90_000 });
  await expect(b.page.locator('#ac-spec')).toHaveValue('ortho');

  // a freshly opened third device already has them (the profile comes with the sign-in)
  const c = await newDevice(browser);
  await login(c.page, user);
  await c.page.goto('/settings/account');
  await expect(c.page.locator('#ac-city')).toHaveValue('Nasr City', { timeout: 30_000 });
  // and none of the devices asks the one-time practice questions again
  await expect(c.page.getByRole('dialog').filter({ hasText: 'Tell us about your practice' })).toHaveCount(0);
  errA.expectClean();
  errB.expectClean();
  await Promise.all([a.context.close(), b.context.close(), c.context.close()]);
});
