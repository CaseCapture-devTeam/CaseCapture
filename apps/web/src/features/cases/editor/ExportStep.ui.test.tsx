import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import * as build from '@/features/export/preview/buildPreview';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { ExportStep } from './ExportStep';

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('export-step-test');
  await db.cases.clear();
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  // The wide dialog is used from 1024px; tests flip this per case.
  setWide(false);
});
afterEach(async () => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width: 1024px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

async function waitFor(check: () => boolean, ms = 4000) {
  for (let t = 0; t < ms && !check(); t += 25) await act(async () => new Promise((r) => setTimeout(r, 25)));
  expect(check()).toBe(true);
}

async function show(opts: { lang?: 'en' | 'ar'; hidden?: string[]; wide?: boolean; widgets?: Record<string, unknown> } = {}) {
  if (opts.lang) await i18n.changeLanguage(opts.lang);
  setWide(!!opts.wide);
  const f = fixtureCase('ortho', { lang: opts.lang });
  f.c.slides.hidden = opts.hidden ?? [];
  if (opts.widgets) f.c.widgets = { ...f.c.widgets, ...opts.widgets };
  useEditor.setState({ c: f.c, photos: f.photos });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
  return f;
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('ul > li[draggable]')];
const thumbsReady = () => rows().length > 0 && rows().every((r) => r.querySelector('[data-slide-thumb] svg'));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (root: ParentNode, re: RegExp) => [...root.querySelectorAll('button')].find((b) => re.test((b.getAttribute('aria-label') || b.textContent || '').trim()));
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const position = () => document.querySelector('[data-testid="preview-position"]')?.textContent ?? '';
const previewTitle = () => document.querySelector('[data-testid="preview-title"]')?.textContent ?? '';

describe('Export step: accepted suggestions that went out of date', () => {
  const warningRows = () => [...host!.querySelectorAll<HTMLElement>('button')].filter((b) => /Accepted but out of date/.test(b.textContent ?? ''));

  it('lists a confirmed skeletal class that the corrected SNA no longer supports, linking to the Clinical step', async () => {
    const f = await show({ widgets: { ceph: { formatVersion: 1, sna: 80, snb: 79, skeletalClass: { value: 'II', decision: 'accepted', suggested: 'II' } } } });
    const rowsNow = warningRows();
    expect(rowsNow).toHaveLength(1);
    expect(rowsNow[0].textContent).toContain('Skeletal class');
    expect(rowsNow[0].textContent).toContain('now suggests');
    // the stored value is untouched
    expect((useEditor.getState().c!.widgets as { ceph: { skeletalClass: { value: string } } }).ceph.skeletalClass.value).toBe('II');
    expect(f.c.widgets.ceph).toBeTruthy();
  });

  it('says nothing when the accepted class still matches, or the dentist chose another on purpose', async () => {
    await show({ widgets: { ceph: { formatVersion: 1, sna: 86, snb: 79, skeletalClass: { value: 'II', decision: 'accepted', suggested: 'II' } } } });
    expect(warningRows()).toHaveLength(0);
    act(() => root?.unmount());
    host?.remove();
    await show({ widgets: { ceph: { formatVersion: 1, sna: 80, snb: 79, skeletalClass: { value: 'II', decision: 'overridden', suggested: 'I' } } } });
    expect(warningRows()).toHaveLength(0);
  });
});

describe('Export step: live slide preview', () => {
  it('shows a thumbnail of every slide in the list, with the multi-page badge and the caption', async () => {
    const f = await show();
    await waitFor(thumbsReady);
    expect(rows()).toHaveLength(document.querySelectorAll('[data-slide-thumb]').length);
    // the notes entry spans 3 pages: first page with a "1/3" badge
    const notesRow = rows().find((r) => /Notes During Treatment/i.test(r.textContent ?? ''))!;
    expect(notesRow.querySelector('[data-testid="thumb-pages"]')?.textContent).toBe('1/3');
    // the cover thumbnail really draws the case: the patient name is inside the SVG
    expect(rows()[0].querySelector('svg')?.textContent).toContain(f.c.patient.name);
    expect(host!.querySelector('[data-testid="preview-note"]')?.textContent).toBe('Preview. The exported file may wrap text slightly differently.');
    // thumbnails are labelled for screen readers
    expect(rows()[0].querySelector('svg')?.getAttribute('aria-label')).toBeTruthy();
  });

  it('dims hidden slides and keeps their thumbnails', async () => {
    await show({ hidden: ['plan'] });
    await waitFor(thumbsReady);
    const plan = rows().find((r) => r.querySelector('button[aria-label^="Preview slide"]')?.getAttribute('aria-label')?.includes('Treatment plan'))!;
    expect(plan.className).toContain('opacity-50');
    expect(plan.querySelector('[data-slide-thumb] svg')).toBeTruthy();
    expect(rows()[0].className).not.toContain('opacity-50');
  });

  it('opens the phone sheet from the Preview button, walks with next/previous and skips hidden slides', async () => {
    await show({ hidden: ['plan'] });
    await waitFor(thumbsReady);
    await click(button(host!, /^Preview$/));
    await waitFor(() => !!dialog());
    expect(document.querySelector('[data-preview-sheet]')).toBeTruthy();
    const total = Number(/of (\d+)/.exec(position())![1]);
    expect(position()).toMatch(/^Slide 1 of /);
    await click(button(dialog()!, /^Next$/));
    expect(position()).toMatch(/^Slide 2 of /);
    await click(button(dialog()!, /^Previous$/));
    expect(position()).toMatch(/^Slide 1 of /);
    expect(button(dialog()!, /^Previous$/)!.hasAttribute('disabled')).toBe(true);
    // hidden slide is not in the walk…
    const titles: string[] = [];
    for (let i = 0; i < total; i++) {
      titles.push(previewTitle());
      await click(button(dialog()!, /^Next$/));
    }
    expect(titles.some((t) => /Treatment plan/.test(t))).toBe(false);
    // …until the toggle includes it
    await click(dialog()!.querySelector('[role="switch"]')!);
    expect(Number(/of (\d+)/.exec(position())![1])).toBe(total + 1);
  });

  it('opens on the tapped slide, and shows a hidden one straight away', async () => {
    await show({ hidden: ['plan'] });
    await waitFor(thumbsReady);
    await click(rows().find((r) => r.querySelector('button[aria-label*="Treatment plan"]'))!.querySelector('[data-testid="slide-thumb-button"]')!);
    await waitFor(() => !!dialog());
    expect(previewTitle()).toContain('Treatment plan');
    expect(dialog()!.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('moves with the arrow keys and the thumbnail strip', async () => {
    await show();
    await waitFor(thumbsReady);
    await click(button(host!, /^Preview$/));
    await waitFor(() => !!dialog());
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(position()).toMatch(/^Slide 2 of /);
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(position()).toMatch(/^Slide 1 of /);
    const strip = dialog()!.querySelector('[data-testid="preview-strip"]')!;
    await click(strip.querySelectorAll('button')[3]);
    expect(position()).toMatch(/^Slide 4 of /);
    expect(strip.querySelector('[aria-current="true"]')).toBe(strip.querySelectorAll('button')[3]);
  });

  it('draws only the current slide and its neighbours in the large view', async () => {
    await show();
    await waitFor(thumbsReady);
    await click(button(host!, /^Preview$/));
    await waitFor(() => !!dialog());
    await click(button(dialog()!, /^Next$/));
    const stage = dialog()!.querySelector('[data-preview-stage]')!;
    expect(stage.querySelectorAll('[data-preview-slide="current"]')).toHaveLength(1);
    expect(stage.querySelectorAll('[data-preview-slide="near"]')).toHaveLength(2);
    expect(stage.querySelectorAll('svg')).toHaveLength(3);
  });

  it('uses a dialog on wide screens', async () => {
    await show({ wide: true });
    await waitFor(thumbsReady);
    await click(button(host!, /^Preview$/));
    await waitFor(() => !!dialog());
    expect(document.querySelector('[data-preview-sheet]')).toBeNull();
    expect(dialog()!.querySelector('[data-preview-stage]')).toBeTruthy();
    expect(dialog()!.textContent).toContain('Slide preview');
  });

  it('follows a change of order in the list and in the preview', async () => {
    await show();
    await waitFor(thumbsReady);
    const titlesInList = () => rows().map((r) => r.querySelector('button[aria-label^="Preview slide"]')?.getAttribute('aria-label')?.replace('Preview slide: ', ''));
    const before = titlesInList();
    // move the second slide down one place with its "later" button
    const second = rows()[1];
    await click(button(second, /Later|down/i));
    const after = titlesInList();
    expect(after[1]).toBe(before[2]);
    expect(after[2]).toBe(before[1]);
    await click(button(host!, /^Preview$/));
    await waitFor(() => !!dialog());
    // wait for the debounced rebuild to land, then the strip order matches the list
    await waitFor(() => {
      const strip = [...dialog()!.querySelectorAll('[data-testid="preview-strip"] button')].map((b) => b.getAttribute('aria-label') ?? '');
      return strip[1]?.includes(after[1] ?? '###') ?? false;
    });
  });

  it('labels everything in Arabic and keeps the Arabic text on the slide', async () => {
    const f = await show({ lang: 'ar' });
    await waitFor(thumbsReady);
    expect(host!.textContent).toContain('معاينة');
    expect(host!.querySelector('[data-testid="preview-note"]')?.textContent).toContain('قد يلتف النص');
    expect(rows()[0].querySelector('svg')?.textContent).toContain(f.c.patient.name);
    await click(button(host!, /^معاينة$/));
    await waitFor(() => !!dialog());
    expect(position()).toMatch(/^الشريحة 1 من /);
    expect(button(dialog()!, /^التالي$/)).toBeTruthy();
    expect(button(dialog()!, /^السابق$/)).toBeTruthy();
    // right-to-left: the arrow that points the way the text runs goes forward
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(position()).toMatch(/^الشريحة 2 من /);
  });

  it('shows a skeleton while the first build runs, in the list and in the large view', async () => {
    // hold the idle callback back so the first build has not run yet
    let held: (() => void) | null = null;
    const g = globalThis as { requestIdleCallback?: unknown; cancelIdleCallback?: unknown };
    g.requestIdleCallback = (cb: () => void) => {
      held = cb;
      return 1;
    };
    g.cancelIdleCallback = () => undefined;
    try {
      await show();
      await act(async () => new Promise((r) => setTimeout(r, 50)));
      expect(held).toBeTruthy();
      expect(host!.querySelectorAll('[data-slide-thumb] svg')).toHaveLength(0);
      expect(host!.querySelectorAll('[data-slide-thumb] .animate-pulse').length).toBeGreaterThan(3);
      await click(button(host!, /^Preview$/));
      await waitFor(() => !!dialog());
      expect(dialog()!.querySelector('[data-testid="preview-skeleton"]')).toBeTruthy();
      await act(async () => held!());
      await waitFor(thumbsReady);
      expect(dialog()!.querySelector('[data-testid="preview-skeleton"]')).toBeNull();
      expect(dialog()!.querySelectorAll('svg').length).toBeGreaterThan(0);
    } finally {
      delete g.requestIdleCallback;
      delete g.cancelIdleCallback;
    }
  });

  it('shows an error with a retry when the build throws, and recovers', async () => {
    const real = build.buildPreviewDeck;
    vi.spyOn(build, 'buildPreviewDeck').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await show();
    await waitFor(() => !!host!.querySelector('[role="alert"]'));
    const alert = host!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('could not be drawn');
    // the export page itself still works: the Generate button is there
    expect(button(host!, /Generate/)).toBeTruthy();
    vi.spyOn(build, 'buildPreviewDeck').mockImplementation(real);
    await click(button(alert, /Try again/));
    await waitFor(thumbsReady);
    expect(host!.querySelector('[role="alert"]')).toBeNull();
  });
});
