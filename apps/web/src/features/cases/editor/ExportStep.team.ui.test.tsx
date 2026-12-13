import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { db, closeUserDb, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { journeyCase } from '@/features/export/preview/fixtures';
import { putCaseRow } from '@/features/team/cache';
import { forgetImportedKeys } from '@/features/team/keys';
import { ExportStep } from './ExportStep';

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let n = 0;

const TEAM = 'DDDDDDDDDDDDDDDD';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  forgetImportedKeys();
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  await openUserDb('export-step-team-test');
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
  vi.unstubAllGlobals();
  await i18n.changeLanguage('en');
});

async function show(opts: { shared?: boolean; colleague?: boolean; lang?: 'en' | 'ar' } = {}) {
  if (opts.lang) await i18n.changeLanguage(opts.lang);
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  const f = journeyCase('ortho', { lang: opts.lang });
  if (opts.shared !== false) {
    f.c.team = { id: TEAM, key: KEY, showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
    const person = (userId: string, name: string, role: string) => ({ userId, name, specialty: null, role, stageGrant: null, joinedAt: 1, removedAt: null });
    await putCaseRow({ id: TEAM, role: 'lead', roster: [person('u-lead', 'Hassan Ali', 'lead'), ...(opts.colleague === false ? [] : [person('u-mona', 'Mona Fathy', 'contributor')])] });
  }
  useEditor.setState({ c: f.c, photos: f.photos });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('ul > li[draggable]')];
const teamRow = (title = 'Treatment team') => rows().find((r) => r.textContent?.includes(title));
const click = (el: Element | undefined | null) => act(async () => void (el as HTMLElement | undefined)?.click());

describe('Export step: the Treatment team in the slide list', () => {
  it('lists the team slide right after the journey, ticked by default, for a shared case with a colleague; the eye hides it', async () => {
    await show();
    const list = rows().map((r) => r.textContent ?? '');
    const at = list.findIndex((t) => t.includes('Treatment team'));
    expect(at).toBeGreaterThan(0);
    expect(list[at - 1]).toContain('Treatment journey');
    const row = teamRow()!;
    const hide = [...row.querySelectorAll('button')].find((b) => /Hide slide/.test(b.getAttribute('aria-label') ?? ''));
    expect(hide).toBeTruthy();
    await click(hide);
    expect(useEditor.getState().c!.slides.hidden).toContain('team');
    expect(teamRow()!.className).toContain('opacity-50');
  });

  it('has no team row for a case that is not shared, or shared with nobody else', async () => {
    await show({ shared: false });
    expect(teamRow()).toBeUndefined();
    act(() => root?.unmount());
    host?.remove();
    await show({ colleague: false });
    expect(teamRow()).toBeUndefined();
  });

  it('names it in Arabic for an Arabic case', async () => {
    await show({ lang: 'ar' });
    expect(teamRow('فريق العلاج')).toBeTruthy();
  });
});
