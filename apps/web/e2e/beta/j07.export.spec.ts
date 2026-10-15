import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, createAccount, login, watchErrors } from './support/app';
import { buildFullCase, goStep } from './support/flows';
import { NO_BLOBS } from './support/skips';
import { downloadFile } from '../support/check';
import { loadPptx, pdfTexts } from '../support/verify';

test('J07 export PowerPoint, PDF and web page; open each file', async ({ page, request, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOBS);
  test.setTimeout(240_000);
  const watch = watchErrors(page);
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: true });
  await goStep(page, c.url, 'export');
  await expect(page.getByText('13 slides')).toBeVisible();

  // all three formats on
  for (const name of ['PDF', 'Interactive web page']) {
    const b = page.getByRole('button', { name: new RegExp(`^${name}`) });
    if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.getByRole('button', { name: /^PowerPoint/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Generate/ }).click();
  await expect(page.getByText('Your files are ready')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-file]')).toHaveCount(3);

  const dir = mkdtempSync(join(tmpdir(), 'cc-beta-'));
  const pptxPath = await downloadFile(page, 'pptx', join(dir, 'case.pptx'));
  const pdfPath = await downloadFile(page, 'pdf', join(dir, 'case.pdf'));
  const htmlPath = await downloadFile(page, 'html', join(dir, 'case.html'));

  // PowerPoint: one slide per page of the preview, with the patient and the finding in its text
  const pp = await loadPptx(pptxPath);
  expect(pp.slideNames.length).toBe(13);
  const slideText = (await Promise.all(pp.slideNames.map((n) => pp.read(n)))).join(' ');
  expect(slideText).toContain('Made Up Patient');
  expect(slideText).toContain('Malposition');
  expect(slideText).toContain('Tooth movement');
  // photos made it into the package
  expect(pp.names.filter((n) => /^ppt\/media\//.test(n)).length).toBeGreaterThanOrEqual(8);

  // PDF: one page per slide, readable text
  const pdf = await pdfTexts(pdfPath);
  expect(pdf.header).toMatch(/^%PDF/);
  expect(pdf.pages.length).toBe(13);
  expect(pdf.pages.join(' ')).toContain('Made Up Patient');
  expect(pdf.pages.join(' ')).toContain('Malposition');

  // web page: a real document with the case in it, opened as a file with no console errors
  const html = readFileSync(htmlPath, 'utf8');
  expect(html.length).toBeGreaterThan(100_000);
  expect(html).toContain('Made Up Patient');
  const viewer = await page.context().newPage();
  const errors: string[] = [];
  viewer.on('pageerror', (e) => errors.push(e.message));
  viewer.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await viewer.goto(pathToFileURL(htmlPath).href);
  await expect(viewer.getByText('Made Up Patient').first()).toBeVisible();
  expect(await viewer.locator('img').count()).toBeGreaterThanOrEqual(8);
  const broken = await viewer.locator('img').evaluateAll((els) => els.filter((e) => e.getAttribute('src') && (!(e as HTMLImageElement).complete || (e as HTMLImageElement).naturalWidth === 0)).map((e) => `${e.getAttribute('class')}|${e.getAttribute('alt')}|${e.getAttribute('loading')}|${(e.getAttribute('src') ?? '').slice(0, 40)}`));
  expect(broken, 'no broken pictures in the web page').toEqual([]);
  expect(errors).toEqual([]);
  watch.expectClean();
});
