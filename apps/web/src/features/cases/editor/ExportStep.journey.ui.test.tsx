import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { fixtureCase, journeyCase } from '@/features/export/preview/fixtures';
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
  await openUserDb('export-step-journey-test');
  await db.cases.clear();
  URL.createObjectURL = vi.fn(() => `blob:ui-${++n}`);
  URL.revokeObjectURL = vi.fn();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(async () => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  useAppConfig.setState({ config: null });
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

async function show(opts: { started?: boolean; journeyOn?: boolean; lang?: 'en' | 'ar' } = {}) {
  if (opts.lang) await i18n.changeLanguage(opts.lang);
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, journey: opts.journeyOn ?? true } } as never });
  const f = opts.started === false ? fixtureCase('ortho', { lang: opts.lang }) : journeyCase('ortho', { lang: opts.lang });
  useEditor.setState({ c: f.c, photos: f.photos });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('ul > li[draggable]')];
const journeyRow = (title = 'Treatment journey') => rows().find((r) => r.textContent?.includes(title));
const click = (el: Element | undefined | null) => act(async () => void (el as HTMLElement | undefined)?.click());

describe('Export step: the treatment journey in the slide list', () => {
  it('lists the journey slide right after the treatment steps, with its name, its page count and its tick, once the journey has started', async () => {
    await show();
    const list = rows().map((r) => r.textContent ?? '');
    const at = list.findIndex((t) => t.includes('Treatment journey'));
    expect(at).toBeGreaterThan(0);
    expect(list[at - 1]).toMatch(/Management|Treatment steps/); // the ortho steps slide is right before it
    const row = journeyRow()!;
    expect(row.textContent).toMatch(/1 slides?/i);
    // ticked by default; the eye hides it from the files and keeps it in the list
    const hide = [...row.querySelectorAll('button')].find((b) => /Hide slide/.test(b.getAttribute('aria-label') ?? ''));
    expect(hide).toBeTruthy();
    await click(hide);
    expect(useEditor.getState().c!.slides.hidden).toContain('journey');
    expect(journeyRow()!.className).toContain('opacity-50');
    expect([...journeyRow()!.querySelectorAll('button')].some((b) => /Show slide/.test(b.getAttribute('aria-label') ?? ''))).toBe(true);
  });

  it('has no journey row for a case that has not started, or when the owner switched the journey off', async () => {
    await show({ started: false });
    expect(journeyRow()).toBeUndefined();
    act(() => root?.unmount());
    host?.remove();
    await show({ journeyOn: false });
    expect(journeyRow()).toBeUndefined();
  });

  it('names it in Arabic for an Arabic case', async () => {
    await show({ lang: 'ar' });
    expect(journeyRow('رحلة العلاج')).toBeTruthy();
  });
});
