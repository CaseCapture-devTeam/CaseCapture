import { test, expect, createAccount, login, expectNoSidewaysScroll, watchErrors } from './support/app';
import { goStep, startCase, recordFinding } from './support/flows';

test('J04 Diagnose: tooth chart, ortho analysis with ceph values, key findings', async ({ page, request }) => {
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  const caseUrl = await startCase(page, 'Orthodontics');
  await goStep(page, caseUrl, 'diagnose');
  await expect(page.getByRole('heading', { name: 'Diagnose', level: 1 }).or(page.getByText('Tooth chart').first())).toBeVisible();

  // tooth chart: tap a tooth, record a finding, confirm; the chart marks it and the Diagnose tab counts it
  await recordFinding(page, '11', 'Malposition');
  await recordFinding(page, '21', 'Missing');
  await expect(page.getByText('2 found')).toBeVisible();
  await expectNoSidewaysScroll(page, 'diagnose chart');

  // a key finding typed as a point, and a suggested one
  await page.getByPlaceholder('Add a point').fill('Severe crowding of the lower arch');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Severe crowding of the lower arch').first()).toBeVisible();
  await page.getByRole('button', { name: /Deep bite/ }).first().click();
  await expect(page.getByText('Deep bite').first()).toBeVisible();

  // cephalometric analysis (Steiner is on by default): type values, see the status words
  const field = (label: RegExp) => page.getByRole('textbox', { name: label }).or(page.getByLabel(label)).first();
  await field(/^SNA/).scrollIntoViewIfNeeded();
  await field(/^SNA/).fill('88');
  await field(/^SNB/).fill('76');
  await field(/^ANB/).fill('12');
  await expect(page.getByText(/Outside the norm\s*[1-9]/)).toBeVisible();
  await expect(page.getByText(/High|Low/).first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.reload();
  // the readings made their own key findings, and they are still there
  await expect(page.getByText('Class II skeletal').first()).toBeVisible();
  await page.getByRole('button', { name: /Cephalometric analysis/ }).first().click();
  await expect(field(/^SNA/)).toHaveValue('88');
  await expect(page.getByText('Severe crowding of the lower arch').first()).toBeVisible();
  watch.expectClean();
});
