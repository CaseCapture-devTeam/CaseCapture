import { test, expect, createAccount, login, expectNoSidewaysScroll, watchErrors } from './support/app';
import { photoFile } from './support/photos';
import { startCase } from './support/flows';
import { NO_BLOBS } from './support/skips';

test('J03 new case with photos: add, sort, before / after, patient step', async ({ page, request, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  const watch = watchErrors(page);
  const u = await createAccount(request);
  await login(page, u);
  const caseUrl = await startCase(page, 'Orthodontics');

  // add eight photos at once: they sort themselves by file name
  const names = ['front.png', 'right.png', 'left.png', 'upper-occlusal.png', 'opg.png', 'ceph.png', 'profile.png', 'photo-x.png'];
  await page.locator('input[type=file][multiple]').first().setInputFiles(names.map((n, i) => photoFile(n, i * 40)));
  await expect(page.getByText('Shot checklist')).toBeVisible();
  await expect(page.locator('main img').first()).toBeVisible();
  await expect.poll(() => page.locator('main img').count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(8);
  const thumbs = await page.locator('main img').evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length);
  expect(thumbs, 'every picture drew').toBeGreaterThanOrEqual(8);
  await expectNoSidewaysScroll(page, 'photos');

  // sorting: the X-ray and the ceph sit in their own groups
  await expect(page.getByRole('heading', { name: /Panoramic \(OPG\)/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Cephalometric/ })).toBeVisible();

  // move one photo to another group with "Move all to..." is group-level; use the by-story tab to prove the second view opens
  await page.getByRole('radio', { name: 'By case story' }).click();
  await expect(page.getByRole('radio', { name: 'By case story' })).toBeChecked();
  await page.getByRole('radio', { name: 'By type' }).click();

  // before / after: pick two photos, add the pair to the case
  await page.getByRole('button', { name: 'Make before/after' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText('Before / after')).toBeVisible();
  await dlg.getByRole('button', { name: 'Add to the case' }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(() => page.locator('main img').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(9);

  // the patient step: type, then reload: it is still there (kept on this device)
  await page.goto(caseUrl.replace('/photos', '/patient'));
  await page.locator('#p-name').fill('Made Up Patient');
  await page.locator('#p-age').fill('14');
  await page.locator('#p-cc').fill('Crowded front teeth');
  await page.waitForTimeout(1200);
  await expectNoSidewaysScroll(page, 'patient');
  await page.reload();
  await expect(page.locator('#p-name')).toHaveValue('Made Up Patient');
  await expect(page.locator('#p-age')).toHaveValue('14');
  await expect(page.locator('#p-cc')).toHaveValue('Crowded front teeth');
  watch.expectClean();
});
