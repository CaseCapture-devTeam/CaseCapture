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
import { findingPhotoCase, fixtureCase } from '@/features/export/preview/fixtures';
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
  await openUserDb('export-step-findings-test');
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

async function show(opts: { lang?: 'en' | 'ar'; linked?: boolean } = {}) {
  if (opts.lang) await i18n.changeLanguage(opts.lang);
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  const f = opts.linked === false ? fixtureCase('ortho', { lang: opts.lang }) : findingPhotoCase('ortho', { lang: opts.lang, plan: [2, 1] });
  useEditor.setState({ c: f.c, photos: f.photos });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('ul > li[draggable]')];
const findingRow = (title = 'Findings in pictures') => rows().find((r) => r.textContent?.includes(title));
const click = (el: Element | undefined | null) => act(async () => void (el as HTMLElement | undefined)?.click());

describe('Export step: findings in pictures in the slide list', () => {
  it('lists the slide right after the problem list, with its name, its page count and its tick; the eye hides it and keeps it in the list', async () => {
    await show();
    const list = rows().map((r) => r.textContent ?? '');
    const at = list.findIndex((t) => t.includes('Findings in pictures'));
    expect(at).toBeGreaterThan(0);
    expect(list[at + 1]).toMatch(/Treatment plan|Treatment/); // the plan follows
    const row = findingRow()!;
    expect(row.textContent).toMatch(/1 slides?/i);
    const hide = [...row.querySelectorAll('button')].find((b) => /Hide slide/.test(b.getAttribute('aria-label') ?? ''));
    expect(hide).toBeTruthy();
    await click(hide);
    expect(useEditor.getState().c!.slides.hidden).toContain('findingPhotos');
    expect(findingRow()!.className).toContain('opacity-50');
    expect([...findingRow()!.querySelectorAll('button')].some((b) => /Show slide/.test(b.getAttribute('aria-label') ?? ''))).toBe(true);
  });

  it('has no such row for a case with no picture on a finding', async () => {
    await show({ linked: false });
    expect(findingRow()).toBeUndefined();
  });

  it('names it in Arabic for an Arabic case', async () => {
    await show({ lang: 'ar' });
    expect(findingRow('النتائج بالصور')).toBeTruthy();
  });
});
