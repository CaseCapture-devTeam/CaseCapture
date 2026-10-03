import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { releaseAll } from '@/features/export/deliver';
import type { GeneratedFile } from '@/features/export/generate';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import ExportCheckPage from './ExportCheckPage';

const mocks = vi.hoisted(() => ({ generateFiles: vi.fn(), buildSample: vi.fn() }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('./sample', async (orig) => {
  const real = await orig<typeof import('./sample')>();
  mocks.buildSample.mockImplementation(real.buildSample);
  return { ...real, buildSample: (...a: Parameters<typeof real.buildSample>) => mocks.buildSample(...a) };
});

vi.setConfig({ testTimeout: 20000 });

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const MIME = { pptx: 'application/x-pptx', pdf: 'application/pdf', html: 'text/html' } as const;
const made = (format: 'pptx' | 'pdf' | 'html', size = 4096): GeneratedFile => ({ format, name: `Sample_Patient_CaseCapture.${format}`, mime: MIME[format], data: new Blob(['x'.repeat(size)], { type: MIME[format] }) });
const storyPng = { id: 'cover', name: 'Sample_story_cover.png', mime: 'image/png' as const, data: new Blob(['png'.repeat(500)], { type: 'image/png' }), width: 1080, height: 1920, hasPhotos: true };

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let clicked: string[] = [];

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const text = () => host!.textContent ?? '';
const byText = (label: string) => [...host!.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label);
const row = (id: string) => host!.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportCheckPage /></MemoryRouter>));
}
const runCheck = async () => {
  await act(async () => byText('Run check')!.click());
  await settle(200);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-check-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  clicked = [];
  Object.defineProperty(navigator, 'userAgent', { value: ANDROID, configurable: true });
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async (_c: unknown, _sp: unknown, _p: unknown, opts: { formats: ('pptx' | 'pdf' | 'html')[]; stories?: boolean }) => {
    if (opts.stories) return { files: [], errors: [], stories: [storyPng] };
    const f = opts.formats[0]!;
    if (f === 'html') return { files: [], errors: [{ format: 'html', message: 'The page engine stopped' }], stories: [] };
    return { files: [made(f)], errors: [], stories: [] };
  });
  URL.createObjectURL = vi.fn(() => `blob:chk-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push(this.download);
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // jsdom cannot draw: the sample pictures then fall back to a tiny stand-in (and the page still works)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  delete (navigator as { userAgent?: string }).userAgent;
  delete (navigator as { clipboard?: unknown }).clipboard;
  releaseAll();
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Check exports on this device', () => {
  it('says what this device is in plain words before anything runs', async () => {
    await render();
    const dl = host!.querySelector('[data-testid="check-device"]')!.textContent!;
    expect(dl).toContain('Android');
    expect(dl).toContain('Chrome, Edge or similar');
    expect(dl).toContain('Installed appNo');
    expect(dl).toContain('Browser inside another appNo');
    expect(dl).toContain('Main buttonDownload');
    expect(host!.querySelector('[data-testid="check-rows"]')).toBeNull();
    expect(mocks.generateFiles).not.toHaveBeenCalled();
  });

  it('builds each format through the real export path, charges nothing and creates no case', async () => {
    await render();
    await runCheck();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(4);
    const [c, sp, photos, opts] = mocks.generateFiles.mock.calls[0]!;
    expect(c.patient.name).toBe('Sample Patient');
    expect(sp.id).toBe('endo');
    expect(photos).toHaveLength(4);
    expect(photos.every((p: { blob: Blob }) => p.blob.size > 0)).toBe(true);
    expect(opts.formats).toEqual(['pptx']);
    expect(mocks.generateFiles.mock.calls.map((a) => a[3].formats[0] ?? 'story')).toEqual(['pptx', 'pdf', 'html', 'story']);
    const storyCall = mocks.generateFiles.mock.calls[3]!;
    expect(storyCall[3]).toMatchObject({ formats: [], stories: true });
    expect(storyCall[0].output.style).toBe('social');
    // the sample has a tooth chart
    expect((c.widgets as { teeth?: unknown }).teeth).toBeTruthy();
    // nothing was written to the database
    expect(await db.cases.count()).toBe(0);
    expect(await db.photos.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('shows pass or fail per format with time and size', async () => {
    await render();
    await runCheck();
    expect(row('pptx').dataset.status).toBe('pass');
    expect(row('pptx').textContent).toMatch(/Made in \d+\.\d s, 4 KB/);
    expect(row('pdf').dataset.status).toBe('pass');
    expect(row('html').dataset.status).toBe('fail');
    expect(row('html').textContent).toContain('Did not work');
    expect(row('html').textContent).toContain('The page engine stopped');
    expect(row('story').dataset.status).toBe('pass');
    expect(row('story').textContent).toContain('Story picture');
  });

  it('lets the owner try the real buttons on the files that were made, and answer "Did the file arrive?"', async () => {
    await render();
    await runCheck();
    const files = host!.querySelectorAll('[data-testid="export-results"] [data-file]');
    expect([...files].map((f) => (f as HTMLElement).dataset.file)).toEqual(['pptx', 'pdf', 'image']);
    const pdfRow = host!.querySelector<HTMLElement>('[data-file="pdf"]')!;
    await act(async () => pdfRow.querySelector<HTMLButtonElement>('button[data-primary-action]')!.click());
    await settle();
    expect(clicked).toEqual(['Sample_Patient_CaseCapture.pdf']);
    expect(pdfRow.querySelector('p[role="status"]')!.textContent).toContain('Downloaded');
    const yes = [...pdfRow.querySelectorAll('button')].find((b) => b.textContent === 'Yes')!;
    const no = [...pdfRow.querySelectorAll('button')].find((b) => b.textContent === 'No')!;
    expect(yes.getAttribute('aria-pressed')).toBe('false');
    await act(async () => yes.click());
    expect(yes.getAttribute('aria-pressed')).toBe('true');
    await act(async () => no.click());
    expect(no.getAttribute('aria-pressed')).toBe('true');
    expect(yes.getAttribute('aria-pressed')).toBe('false');
  });

  it('"Copy report" puts a short plain-text report on the clipboard', async () => {
    const writeText = vi.fn(async (_t: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await render();
    await runCheck();
    const pdfRow = host!.querySelector<HTMLElement>('[data-file="pdf"]')!;
    await act(async () => [...pdfRow.querySelectorAll('button')].find((b) => b.textContent === 'No')!.click());
    const pptxRow = host!.querySelector<HTMLElement>('[data-file="pptx"]')!;
    await act(async () => [...pptxRow.querySelectorAll('button')].find((b) => b.textContent === 'Yes')!.click());
    await act(async () => byText('Copy report')!.click());
    await settle();
    expect(writeText).toHaveBeenCalledTimes(1);
    const report = writeText.mock.calls[0]![0];
    expect(report).toContain('CaseCapture export check');
    expect(report).toContain('App version:');
    expect(report).toContain('Device: Android');
    expect(report).toContain('Installed app (standalone): no');
    expect(report).toContain('Browser inside another app: no');
    expect(report).toContain('Main button on this device: download (android)');
    expect(report).toContain(`User agent: ${ANDROID}`);
    expect(report).toMatch(/- PowerPoint: OK, \d+\.\d s, 4 KB/);
    expect(report).toContain('- Interactive web page: FAILED');
    expect(report).toContain('The page engine stopped');
    expect(report).toContain('- PowerPoint: yes');
    expect(report).toContain('- PDF: NO');
    expect(report).toContain('- Story picture: not answered');
    expect(report).not.toContain('Ali'); // no patient data: the case is made up
    expect(host!.textContent).toContain('Report copied.');
  });

  it('when the clipboard is refused, the report is shown to copy by hand', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => Promise.reject(new Error('no')) }, configurable: true });
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    await render();
    await runCheck();
    await act(async () => byText('Copy report')!.click());
    await settle();
    expect(text()).toContain('Could not copy');
    expect(host!.querySelector('textarea')!.value).toContain('CaseCapture export check');
  });

  it('a build that throws is a failed row, not a broken page', async () => {
    mocks.generateFiles.mockRejectedValue(new Error('canvas is not available'));
    await render();
    await runCheck();
    for (const id of ['pptx', 'pdf', 'html', 'story']) expect(row(id).dataset.status).toBe('fail');
    expect(row('pptx').textContent).toContain('canvas is not available');
    expect(host!.querySelector('[data-testid="export-results"]')).toBeNull();
    expect(byText('Run again')).toBeDefined();
  });

  it('if the sample itself cannot be made, it says so with a way to try again', async () => {
    mocks.buildSample.mockRejectedValueOnce(new Error('no canvas'));
    await render();
    await runCheck();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('The check could not start');
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    await act(async () => byText('Run check')!.click());
    await settle(200);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(4);
  });

  it('warns when this is the browser inside another app', async () => {
    Object.defineProperty(navigator, 'userAgent', { value: `${ANDROID} [FB_IAB/FB4A;FBAV/450.0.0.38.109;]`, configurable: true });
    await render();
    expect(host!.querySelector('[role="status"]')!.textContent).toContain('This is the browser inside Facebook');
    expect(host!.querySelector('[data-testid="check-device"]')!.textContent).toContain('Browser inside another appFacebook');
  });

  it('works in Arabic: Arabic words, and the Arabic sample when Arabic is chosen', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(text()).toContain('فحص التصدير على هذا الجهاز');
    expect(host!.querySelector('[data-testid="check-device"]')!.textContent).toContain('أندرويد');
    await act(async () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'ابدأ الفحص')!.click());
    await settle(200);
    const c = mocks.generateFiles.mock.calls[0]![0];
    expect(c.output.lang).toBe('ar');
    expect(c.patient.name).toBe('مريض تجريبي');
    expect(text()).toContain('تم الإنشاء في');
  });

  it('English UI can still check the Arabic sample', async () => {
    await render();
    const arabic = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'العربية')!;
    await act(async () => arabic.click());
    await runCheck();
    expect(mocks.generateFiles.mock.calls[0]![0].output.lang).toBe('ar');
  });
});
