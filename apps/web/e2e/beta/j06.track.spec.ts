import { test, expect, createAccount, login, expectNoSidewaysScroll, watchErrors } from './support/app';
import { goStep, startCase, recordFinding, chooseSuggestedTreatment } from './support/flows';

test('J06 Track: tick steps, move a step, finish the case', async ({ page, request }) => {
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  const caseUrl = await startCase(page, 'Orthodontics');
  await goStep(page, caseUrl, 'diagnose');
  await recordFinding(page, '11', 'Malposition');
  await goStep(page, caseUrl, 'plan');
  await chooseSuggestedTreatment(page, 'Tooth movement');

  await goStep(page, caseUrl, 'track');
  await expect(page.getByText('0 of 1 steps').first()).toBeVisible();
  // add a second step to the first stage with a suggested chip
  await page.getByRole('button', { name: /^\+?\s*Extractions$/ }).first().click();
  await expect(page.getByText('0 of 2 steps').first()).toBeVisible();

  // tick one step with the big "Mark done" button
  await page.getByRole('button', { name: /^Mark done/ }).first().click();
  await expect(page.getByText('1 of 2 steps').first()).toBeVisible();
  await expectNoSidewaysScroll(page, 'track');

  // move the planned step to the last stage with its menu: it keeps its place in the list of steps
  await page.getByRole('button', { name: 'More for Tooth movement: 11' }).click();
  await page.getByRole('menuitem', { name: /Move to stage/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Finishing/ }).click();
  await expect(page.locator('[data-stage]', { hasText: 'Finishing' }).getByText('Tooth movement: 11')).toBeVisible();
  await expect(page.getByText('1 of 2 steps').first()).toBeVisible();

  // it survives a reload
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.locator('[data-stage]', { hasText: 'Finishing' }).getByText('Tooth movement: 11')).toBeVisible();
  await expect(page.getByText('1 of 2 steps').first()).toBeVisible();

  // tick the last step: the case is finished (the progress says 2 of 2 and the mouth shows the finished tooth)
  await page.getByRole('button', { name: /^Not done yet\. Tap to mark done · Tooth movement: 11/ }).click();
  await expect(page.getByText('2 of 2 steps').first()).toBeVisible();
  await expect(page.getByText('1 of 1 tooth finished')).toBeVisible();

  // the Cases list tells the same
  await page.waitForTimeout(900);
  await page.goto('/cases');
  await expect(page.getByText('2/2')).toBeVisible();
  watch.expectClean();
});
