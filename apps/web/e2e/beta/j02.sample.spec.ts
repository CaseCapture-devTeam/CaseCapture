import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, createAccount, login, expectNoSidewaysScroll, watchErrors } from './support/app';
import { settleFirstRun } from './support/flows';
import { downloadFile } from '../support/check';
import { loadPptx } from '../support/verify';

test('J02 sample case: open it, export it, the files say SAMPLE, then "Make my own"', async ({ page, request }) => {
  test.setTimeout(240_000);
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  await settleFirstRun(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Open the sample case/ }).click();
  await expect(page).toHaveURL(/\/cases\/[a-z0-9]{12}\/photos/);
  await expect(page.getByText('Sample case · made-up patient')).toBeVisible();
  await expectNoSidewaysScroll(page, 'sample case');
  const caseUrl = page.url();

  // export it
  await page.goto(caseUrl.replace('/photos', '/export'));
  await expect(page.getByText(/slides$/).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Generate/ }).click();
  await expect(page.getByText('Your files are ready')).toBeVisible({ timeout: 120_000 });
  const file = await downloadFile(page, 'pptx', join(mkdtempSync(join(tmpdir(), 'cc-sample-')), 'sample.pptx'));
  const pp = await loadPptx(file);
  const text = (await Promise.all(pp.slideNames.map((n) => pp.read(n)))).join(' ');
  expect(text.toUpperCase(), 'the exported sample says it is a sample').toContain('SAMPLE');
  await expect(page.getByText(/SAMPLE/i).first()).toBeVisible();

  // "Make my own" leaves the sample for a new case of the dentist's own
  await page.getByRole('button', { name: 'Make my own' }).first().click();
  // the new case is a blank one of the same specialty (no questions asked)
  await page.waitForURL(/\/cases\/[a-z0-9]{12}\/photos/);
  expect(page.url()).not.toBe(caseUrl);
  await expect(page.getByText('New patient').first()).toBeVisible();
  await expect(page.getByText('Sample case · made-up patient')).toHaveCount(0);
  watch.expectClean();
});
