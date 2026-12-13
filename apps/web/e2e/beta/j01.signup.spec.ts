import { test, expect, newUser, waitMail, linkIn, expectNoSidewaysScroll, watchErrors } from './support/app';

test('J01 sign up, verify the e-mail, first-run profile, Home', async ({ page }) => {
  const watch = watchErrors(page);
  const u = newUser('j01');

  await page.goto('/register');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expectNoSidewaysScroll(page, 'register');
  await page.locator('input[name="name"]').fill(u.name);
  await page.locator('input[name="phone"]').fill(u.phone);
  await page.locator('input[name="email"]').fill(u.email);
  await page.locator('input[name="password"]').fill(u.password);
  await page.locator('form input[type="checkbox"]').check();
  await page.locator('form button[type="submit"]').click();

  // a brand-new dentist sees the "How it works" story first
  await page.waitForURL(/how-it-works/);
  await expectNoSidewaysScroll(page, 'story');
  await page.getByRole('button', { name: 'Skip' }).click();

  // then Home, with the one-time practice questions on top
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Tell us about your practice')).toBeVisible();
  await dialog.locator('#ob-gov').selectOption('cairo');
  await dialog.locator('#ob-city').fill('Nasr City');
  await dialog.locator('#ob-spec').selectOption('ortho');
  await dialog.locator('#ob-clinic').selectOption('private');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Tell us about your practice')).toBeHidden();

  // the e-mail is still unverified: Home says so; the link from the (local) mail confirms it
  await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();
  const mail = await waitMail(u.email, /verify-email/);
  await page.goto(linkIn(mail, '/verify-email'));
  await expect(page.getByText('Email verified')).toBeVisible();
  await page.getByRole('link', { name: 'Continue' }).or(page.getByRole('button', { name: 'Continue' })).first().click();
  await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();
  await expectNoSidewaysScroll(page, 'home');
  // the profile answers were saved: Settings shows them
  await page.goto('/settings/account');
  await expect(page.locator('#ac-city, input[value="Nasr City"]').first()).toBeVisible();
  watch.expectClean();
});
