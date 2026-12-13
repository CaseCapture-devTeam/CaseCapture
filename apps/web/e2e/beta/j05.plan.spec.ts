import { test, expect, createAccount, login, expectNoSidewaysScroll, watchErrors } from './support/app';
import { goStep, startCase, recordFinding, chooseSuggestedTreatment } from './support/flows';

test('J05 Plan: choose treatments at the teeth, steps appear, plan summary', async ({ page, request }) => {
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  const caseUrl = await startCase(page, 'Orthodontics');
  await goStep(page, caseUrl, 'diagnose');
  await recordFinding(page, '11', 'Malposition');
  await recordFinding(page, '21', 'Malposition');

  await goStep(page, caseUrl, 'plan');
  // two teeth with the same finding are one problem: one choice plans both
  await expect(page.getByText(/problems? still needs? a treatment/).first()).toBeVisible();
  await chooseSuggestedTreatment(page, 'Tooth movement');
  await expect(page.getByText('1 of 1 problems have a treatment').filter({ visible: true }).first()).toBeVisible();
  await expectNoSidewaysScroll(page, 'plan');

  // the steps and the summary wrote themselves
  await expect(page.getByText(/Tooth movement: 11/).first()).toBeVisible();
  await expect(page.getByText(/Written for you from the chart/)).toBeVisible();
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.getByText('1 of 1 problems have a treatment').filter({ visible: true }).first()).toBeVisible();

  // Track now has the steps, in the stage the pop-up promised
  await goStep(page, caseUrl, 'track');
  await expect(page.getByText('0 of 1 steps').first()).toBeVisible();
  watch.expectClean();
});
