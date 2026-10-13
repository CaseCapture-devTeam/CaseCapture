import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultContentDoc, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import type { StoryFile } from '@/features/export/stories/makeStories';
import { useContent } from '@/features/content/store';
import { useSession } from '@/features/auth/session';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

const mocks = vi.hoisted(() => ({
  generateFiles: vi.fn(),
  authorise: vi.fn(async () => ({ ok: true as const, charge: null })),
  downloadBlob: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles, downloadBlob: mocks.downloadBlob }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const file = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Jane_CaseCapture.${format}`, mime: 'application/octet-stream', data: new Blob(['x']) });
const story = (id: StoryFile['id'], hasPhotos: boolean): StoryFile => ({ id, name: `Jane_story_${id}.png`, mime: 'image/png', data: new Blob(['png']), width: 1080, height: 1920, hasPhotos });

function licence(plan: string) {
  useSession.setState({
    licence: { plan: { id: plan, name: plan, billing: null }, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true } } as unknown as LicenceClaims,
    online: true,
  });
}
async function show(opts: { style?: string; plan?: string; lockStyles?: Record<string, string[]> } = {}) {
  const f = fixtureCase('ortho');
  f.c.output = { ...f.c.output, formats: ['pptx', 'pdf'] };
  if (opts.style) f.c.output.style = opts.style;
  licence(opts.plan ?? 'pro');
  const doc = defaultContentDoc();
  for (const [id, plans] of Object.entries(opts.lockStyles ?? {})) doc.exportAccess.exportStyles[id] = plans;
  useContent.setState({ doc: { ...doc, version: 3 } });
  await db.cases.put(f.c);
  useEditor.setState({ c: f.c, photos: f.photos, loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
  return f;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const waitFor = async (check: () => boolean, ms = 4000) => {
  for (let t = 0; t < ms && !check(); t += 25) await settle(25);
  expect(check()).toBe(true);
};
const card = (id: string) => host!.querySelector<HTMLButtonElement>(`[data-style-id="${id}"]`)!;
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const generateNow = async () => {
  await act(async () => generate().click());
  await settle(150);
};
const button = (label: string | RegExp, scope: ParentNode = document) =>
  [...scope.querySelectorAll('button')].find((b) => (typeof label === 'string' ? (b.textContent ?? '').includes(label) : label.test(b.textContent ?? ''))) as HTMLButtonElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-styles-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [file('pptx'), file('pdf')], errors: [], stories: [] }));
  mocks.authorise.mockClear();
  mocks.downloadBlob.mockClear();
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', logoDataUrl: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  useContent.setState({ doc: null });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Export step: the Style picker', () => {
  it('shows "My own look" and the five styles, each with a sample of the dentist’s own case', async () => {
    const f = await show();
    expect(host!.querySelector('[data-testid="style-picker"]')).toBeTruthy();
    expect([...host!.querySelectorAll('[data-style-id]')].map((b) => b.getAttribute('data-style-id'))).toEqual(['custom', 'brand', 'dark', 'journal', 'patient', 'social']);
    await waitFor(() => host!.querySelectorAll('[data-style-thumb] svg').length === 6);
    // the samples are the real cover slide: the patient name is in the SVG (the story sample, by design, never carries the name)
    const withName = [...host!.querySelectorAll('[data-style-id]')].filter((b) => b.querySelector('svg')?.textContent?.includes(f.c.patient.name)).map((b) => b.getAttribute('data-style-id'));
    expect(withName).toEqual(['custom', 'brand', 'dark', 'journal', 'patient']);
    expect(card('social').querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 7.5 13.333');
    expect(card('dark').querySelector('svg rect[data-part="background"]')?.getAttribute('fill')).toBe('#0A0B0D');
    // "My own look" is selected for a case with no style (every older case)
    expect(card('custom').getAttribute('aria-pressed')).toBe('true');
    expect(card('dark').getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps the old theme, layout and web pickers under a collapsed "Fine-tune"', async () => {
    await show();
    // (was a native <details>; it is the shared SectionFold now: a real button with aria-expanded, closed, its content kept in the page)
    const details = host!.querySelector<HTMLElement>('[data-testid="fine-tune"]')!;
    const toggle = details.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(details.querySelector('[hidden]')!.id);
    expect(toggle.textContent).toContain('Fine-tune');
    expect(details.querySelector('#export-design')).toBeTruthy();
    expect(details.textContent).toContain('Colour theme');
    // the style picker is above it, not inside it
    expect(details.contains(host!.querySelector('[data-testid="style-picker"]'))).toBe(false);
    expect(host!.querySelector('[data-testid="style-picker"]')!.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a tap on a style sets it for the case; "My own look" clears it; a fine-tune pick leaves the style', async () => {
    await show();
    await act(async () => card('dark').click());
    expect(useEditor.getState().c!.output.style).toBe('dark');
    expect(card('dark').getAttribute('aria-pressed')).toBe('true');
    expect(card('custom').getAttribute('aria-pressed')).toBe('false');
    await act(async () => card('journal').click());
    expect(useEditor.getState().c!.output.style).toBe('journal');
    // the references box belongs to the journal style
    expect(host!.querySelector('#export-references')).toBeTruthy();
    await act(async () => {
      const box = host!.querySelector<HTMLTextAreaElement>('#export-references')!;
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'Smith J. A case. 2020.\nLee K. Another. 2021.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(useEditor.getState().c!.references).toEqual(['Smith J. A case. 2020.', 'Lee K. Another. 2021.']);
    await act(async () => card('custom').click());
    expect('style' in useEditor.getState().c!.output).toBe(false);
    expect(host!.querySelector('#export-references')).toBeNull();
    // choosing a colour theme in Fine-tune means "my own look" again
    await act(async () => card('patient').click());
    expect(useEditor.getState().c!.output.style).toBe('patient');
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid="fine-tune"] button[aria-label="Midnight Gold"]')!.click());
    expect(useEditor.getState().c!.output.theme).toBe('gold');
    expect('style' in useEditor.getState().c!.output).toBe(false);
  });

  it('has 44 px tall touch targets and a name, a description and an accessible label on every card', async () => {
    await show();
    for (const b of host!.querySelectorAll<HTMLButtonElement>('[data-style-id]')) {
      expect(b.className).toContain('min-h-11');
      expect(b.getAttribute('aria-label')).toBeTruthy();
      expect(b.textContent!.length).toBeGreaterThan(10);
    }
    expect(host!.querySelector('[data-testid="fine-tune"] button[aria-expanded]')!.className).toContain('min-h-11'); // the Fine-tune header (was a <summary>)
  });

  it('locked styles are marked, cannot be picked, and a locked one already on the case is dropped', async () => {
    await show({ plan: 'trial', lockStyles: { social: ['pro'], journal: ['pro'] } });
    expect(card('social').getAttribute('aria-disabled')).toBe('true');
    expect(card('social').getAttribute('aria-label')).toContain('Upgrade to unlock');
    expect(card('journal').getAttribute('aria-disabled')).toBe('true');
    expect(card('dark').getAttribute('aria-disabled')).toBeNull();
    await act(async () => card('social').click());
    expect('style' in useEditor.getState().c!.output).toBe(false);
    await act(async () => card('dark').click());
    expect(useEditor.getState().c!.output.style).toBe('dark');
  });

  it('a case that already has a style the plan does not include loses it (back to its own look)', async () => {
    await show({ plan: 'trial', style: 'social', lockStyles: { social: ['pro'] } });
    await settle();
    expect('style' in useEditor.getState().c!.output).toBe(false);
    expect(card('custom').getAttribute('aria-pressed')).toBe('true');
  });

  it('the same style is open for a plan that has it', async () => {
    await show({ plan: 'pro', style: 'social', lockStyles: { social: ['pro'] } });
    await settle();
    expect(useEditor.getState().c!.output.style).toBe('social');
    expect(card('social').getAttribute('aria-pressed')).toBe('true');
  });

  it('works in Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(host!.querySelector('[data-testid="style-picker"]')!.textContent).toContain('النمط');
    expect(card('patient').textContent).toContain('مناسب للمريض');
    expect(card('custom').textContent).toContain('مظهري الخاص');
  });

  it('the clinic brand style says so when there is no logo to take colours from', async () => {
    await show({ style: 'brand' });
    expect(host!.querySelector('[data-testid="brand-note"]')!.textContent).toContain('Add your clinic logo in Settings');
  });
});

describe('Export step: styles never change what an export costs', () => {
  it('generating with a style makes the same credit checks as generating without one', async () => {
    await show();
    await generateNow();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    const plain = mocks.authorise.mock.calls.length;
    expect(mocks.generateFiles.mock.calls[0][3]).toMatchObject({ stories: false });
    expect(useEditor.getState().c!.output.style).toBeUndefined();

    // same case again (a free re-export), now with the social-stories style
    await act(async () => card('social').click());
    mocks.authorise.mockClear();
    await generateNow();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(2);
    expect(mocks.generateFiles.mock.calls[1][3]).toMatchObject({ stories: true });
    expect(mocks.generateFiles.mock.calls[1][2]).toBeTruthy();
    expect(mocks.authorise.mock.calls.length).toBeLessThanOrEqual(plain); // never an extra charge for the pictures
    const caseSent = mocks.generateFiles.mock.calls[1][0] as { output: { style?: string } };
    expect(caseSent.output.style).toBe('social');
  });

  it('only the social style asks for story pictures', async () => {
    for (const style of ['brand', 'dark', 'journal', 'patient']) {
      mocks.generateFiles.mockClear();
      await show({ style });
      await generateNow();
      expect(mocks.generateFiles.mock.calls[0][3], style).toMatchObject({ stories: false });
      await act(async () => root!.unmount());
      host!.remove();
      root = host = null;
    }
  });

  it('a locked style is never sent to the engines', async () => {
    await show({ plan: 'trial', style: 'journal', lockStyles: { journal: ['pro'] } });
    await settle();
    await generateNow();
    expect((mocks.generateFiles.mock.calls[0][0] as { output: { style?: string } }).output.style).toBeUndefined();
  });
});

describe('Export step: story pictures', () => {
  /** The names of the files a download was started for (an anchor with a "download" name was clicked). */
  let clicked: string[] = [];
  const downloads = () => clicked;
  beforeEach(() => {
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.download);
    });
  });
  const withStories = (stories: StoryFile[]) => mocks.generateFiles.mockImplementation(async () => ({ files: [file('pptx')], errors: [], stories }));

  it('shows the story pictures after a social export, with a consent reminder before anything is shared', async () => {
    withStories([story('cover', true), story('whatWeDid', false), story('clinic', false)]);
    await show({ style: 'social' });
    await generateNow();
    const results = host!.querySelector('[data-testid="story-results"]')!;
    expect(results.textContent).toContain('3 vertical pictures, 1080 x 1920');
    expect(results.querySelectorAll('img')).toHaveLength(3);
    await act(async () => button('Download all', results)!.click());
    // the reminder comes first: nothing was downloaded yet
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Make sure your patient agreed before sharing their photos.');
    expect(mocks.downloadBlob).not.toHaveBeenCalled();
    await act(async () => button('Cancel', dialog)!.click());
    await settle(600);
    expect(mocks.downloadBlob).not.toHaveBeenCalled();
    await act(async () => button('Download all', results)!.click());
    await act(async () => button('My patient agreed', document.querySelector('[role="dialog"]')!)!.click());
    await settle(1500);
    // ONE zip with all three pictures, not three timed downloads
    expect(mocks.downloadBlob).not.toHaveBeenCalled();
    expect(downloads()).toEqual(['Jane_stories.zip']);
    expect(results.querySelector('[role="status"]')!.textContent).toContain('Downloaded');
    expect(useEditor.getState().c!.sharedAt).toBeTruthy();
  });

  it('asks nothing when no picture shows the patient', async () => {
    withStories([story('whatWeDid', false), story('clinic', false)]);
    await show({ style: 'social' });
    await generateNow();
    const results = host!.querySelector('[data-testid="story-results"]')!;
    await act(async () => button('Download all', results)!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await settle(900);
    expect(downloads()).toEqual(['Jane_stories.zip']);
  });

  it('there is no story card for the other styles or before an export', async () => {
    await show({ style: 'patient' });
    expect(host!.querySelector('[data-testid="story-results"]')).toBeNull();
    await generateNow();
    expect(host!.querySelector('[data-testid="story-results"]')).toBeNull();
  });
});
