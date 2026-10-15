import { test, createAccount, login } from './support/app';
import { startCase } from './support/flows';
import { photoFile } from './support/photos';
test('explore cover', async ({ page, request }) => {
  await login(page, await createAccount(request));
  await startCase(page, 'Orthodontics');
  const names = ['front.png', 'right.png', 'profile.png', 'smile.png'];
  await page.locator('input[type=file][multiple]').first().setInputFiles(names.map((n, i) => photoFile(n, i * 40)));
  await page.locator('main img').nth(3).waitFor();
  const group = page.getByRole('heading', { name: /^Extraoral/ }).locator('xpath=ancestor::*[.//select][1]');
  await group.locator('select').first().selectOption({ label: 'Cover / profile photo' });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'beta-shots/c1.png', fullPage: true });
  console.log((await page.locator('main h3').allInnerTexts()).join(' | '));
});
