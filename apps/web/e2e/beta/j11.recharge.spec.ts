import { test, expect, createAccount, login, newDevice, OWNER, watchErrors } from './support/app';
import { settleFirstRun } from './support/flows';
import { photoFile } from './support/photos';

test('J11 recharge request with a made-up receipt, the owner approves it in the console', async ({ page, request, browser, browserName }) => {
  test.skip(browserName === 'webkit', 'the receipt picture is stored through the same file path that Playwright WebKit on Windows cannot do; the console part is covered on Chromium');
  test.setTimeout(240_000);
  const watch = watchErrors(page);
  const dentist = await createAccount(request);
  await login(page, dentist);
  await settleFirstRun(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recharge' }).first().click();
  const d = page.getByRole('dialog');
  await d.getByText('Wallet').first().click();
  await d.getByRole('button', { name: /EGP 100/ }).click();
  await expect(d.getByText('= 10 cases').first()).toBeVisible();
  await d.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(d.getByText('Send exactly')).toBeVisible();
  await d.getByRole('button', { name: /add receipt/ }).click();
  // a receipt is needed: without one the request is refused with a message, not sent
  await d.getByRole('button', { name: 'Send request' }).click();
  await expect(d.getByText('Step 3 of 3: Receipt')).toBeVisible();
  await d.locator('input[type=file]').first().setInputFiles(photoFile('receipt.png', 120));
  await d.locator('#ck-phone').fill('01012345678');
  await d.locator('#ck-ref').fill(`TX-${Date.now()}`);
  await d.getByRole('button', { name: 'Send request' }).click();
  await expect(d.getByText('Request sent')).toBeVisible({ timeout: 30_000 });
  const code = (await d.getByText(/^CC-[A-Z0-9]+$/).first().innerText()).trim();
  await d.getByRole('button', { name: 'Done' }).click();

  // the owner, in the console
  const owner = await newDevice(browser);
  const ownerErrors = watchErrors(owner.page);
  await login(owner.page, OWNER);
  await owner.page.goto('/admin/requests');
  // (the dentist's one-time practice questions also come up for the owner account)
  const notNow = owner.page.getByRole('dialog').getByRole('button', { name: 'Not now' });
  await notNow.waitFor({ timeout: 8000 }).then(() => notNow.click()).catch(() => undefined);
  const row = owner.page.locator('tr, [role=row], li, article').filter({ hasText: code }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.getByText('EGP 100').first()).toBeVisible();
  await row.getByRole('button', { name: 'Approve' }).click();
  const confirm = owner.page.getByRole('dialog').filter({ hasText: `Approve ${code}?` });
  await confirm.getByRole('button', { name: 'Approve', exact: true }).click();
  // an approved request leaves the Pending list
  await expect(owner.page.locator('tr, [role=row], li, article').filter({ hasText: code })).toHaveCount(0, { timeout: 30_000 });

  // the dentist now has the credits (the app catches up by itself; a reload makes sure)
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(/Credits 10|10 credits|Credits: 10/).first()).toBeVisible({ timeout: 6000 });
  }).toPass({ timeout: 90_000, intervals: [4000] });
  ownerErrors.expectClean();
  watch.expectClean();
  await owner.context.close();
});
