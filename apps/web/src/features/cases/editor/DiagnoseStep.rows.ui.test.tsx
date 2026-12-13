import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { usePhotoHealth } from '@/features/photos/health/store';
import type { PhotoRecord } from '@/domain/types';
import { chartOf, chartPerTooth, current, openCase, writeTool } from '../cycle/cycle.testkit';
import { setKeyFinding } from '../cycle/sync';
import { upgradeRows } from '../cycle/upgradeRows';
import { addPointPhoto } from '../pointPhotos';
import { DiagnoseStep } from './DiagnoseStep';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackPointPhotoAdd: vi.fn(), trackPointPhotoPick: vi.fn() }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

const PULP = 'caries.deep';
const K = (id: string) => `i:teeth|${id}`;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `diagnose-rows-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  usePhotoHealth.setState({ state: 'ok' });
});
afterEach(async () => {
  dismissAllConfirms();
  useLightbox.getState().close();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  document.documentElement.dir = 'ltr';
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const photo = (id: string): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'intraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 }) as PhotoRecord;

/** An endo case with Caries · deep on 16 and 46 (one row each) and a Full mouth calculus (one row), with these photos in the case. */
async function show(photos: PhotoRecord[], setup: () => void, lang: 'en' | 'ar' = 'en') {
  await i18n.changeLanguage(lang);
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  openCase('endo');
  setup();
  const c = current();
  const rows = photos.map((p) => ({ ...p, caseId: c.id }));
  if (rows.length) await db.photos.bulkAdd(rows);
  useEditor.setState({ photos: rows });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <DiagnoseStep clinical={null} />
        <ConfirmHost />
        <LightboxHost />
      </MemoryRouter>,
    ),
  );
}
const tap = (b: Element | undefined | null) => act(async () => void (b as HTMLElement).click());
const row = (key: string) => host!.querySelector<HTMLElement>(`[data-problem-point="${key}"]`)!;
const camera = (key: string) => row(key).querySelector<HTMLElement>('[data-point-camera]')!;
const star = (key: string) => row(key).querySelector<HTMLElement>('[data-key-star]')!;
const thumbs = (key: string) => [...row(key).querySelectorAll('[data-point-thumb]')].map((b) => b.getAttribute('data-point-thumb'));
/** The text of a teeth badge without the marks that keep numbers left to right. */
const numbers = (el: Element | null) => (el?.textContent ?? '').replace(/[⁦⁩]/g, '');
const PER_TOOTH = () => writeTool('teeth', chartPerTooth({ '16': [PULP], '46': [PULP] }));

describe('the Diagnose list: one row for each tooth chosen on its own', () => {
  it('two rows with the same name, each with its own teeth badge, its own camera and count, its own photos and its own star', async () => {
    await show([photo('a1'), photo('a2'), photo('b1')], () => {
      PER_TOOTH();
      useEditor.getState().update((d) => {
        d.pointPhotos = addPointPhoto(addPointPhoto(addPointPhoto(undefined, K(`${PULP}@16`), 'a1', '16'), K(`${PULP}@16`), 'a2', '16'), K(`${PULP}@46`), 'b1', '46');
      });
      setKeyFinding(Object.keys(current().problem).find((s) => current().problem[s]!.length)!, 'Caries · deep: 46', false); // 16 is a key point, 46 is not
    });
    const keys = [...host!.querySelectorAll('[data-problem-point]')].map((r) => r.getAttribute('data-problem-point'));
    expect(keys).toEqual([K(`${PULP}@16`), K(`${PULP}@46`)]);
    expect(host!.querySelectorAll('[data-problem-name]')[0]!.textContent).toBe('Caries · deep');
    expect(host!.querySelectorAll('[data-problem-name]')[1]!.textContent).toBe('Caries · deep');
    expect(numbers(row(K(`${PULP}@16`)).querySelector('[data-problem-teeth]'))).toBe('16');
    expect(numbers(row(K(`${PULP}@46`)).querySelector('[data-problem-teeth]'))).toBe('46');
    // its own camera, with its own count
    expect(camera(K(`${PULP}@16`)).getAttribute('data-count')).toBe('2');
    expect(camera(K(`${PULP}@46`)).getAttribute('data-count')).toBe('1');
    expect(camera(K(`${PULP}@16`)).className).toContain('size-11');
    // its own photos
    expect(thumbs(K(`${PULP}@16`))).toEqual(['a1', 'a2']);
    expect(thumbs(K(`${PULP}@46`))).toEqual(['b1']);
    // its own star
    expect(star(K(`${PULP}@16`)).getAttribute('aria-pressed')).toBe('true');
    expect(star(K(`${PULP}@46`)).getAttribute('aria-pressed')).toBe('false');
    // tapping 46's star does not touch 16's
    await tap(star(K(`${PULP}@46`)));
    expect(star(K(`${PULP}@46`)).getAttribute('aria-pressed')).toBe('true');
    await tap(star(K(`${PULP}@16`)));
    expect(star(K(`${PULP}@16`)).getAttribute('aria-pressed')).toBe('false');
    expect(star(K(`${PULP}@46`)).getAttribute('aria-pressed')).toBe('true');
  });

  it('teeth chosen together stay one row, and a whole mouth is one row', async () => {
    await show([], () => {
      writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP], '11': ['periodontal.calculus'], '21': ['periodontal.calculus'] }));
    });
    expect([...host!.querySelectorAll('[data-problem-point]')].map((r) => r.getAttribute('data-problem-point'))).toEqual([K(PULP), K('periodontal.calculus')]);
    expect(numbers(row(K(PULP)).querySelector('[data-problem-teeth]'))).toBe('16, 46');
  });

  it('works in Arabic, right to left: two rows, each with its own camera and star', async () => {
    await show(
      [photo('a1'), photo('b1')],
      () => {
        PER_TOOTH();
        useEditor.getState().update((d) => {
          d.pointPhotos = addPointPhoto(addPointPhoto(undefined, K(`${PULP}@16`), 'a1', '16'), K(`${PULP}@46`), 'b1', '46');
        });
      },
      'ar',
    );
    expect(document.documentElement.dir).toBe('rtl');
    expect(host!.querySelectorAll('[data-problem-point]')).toHaveLength(2);
    expect(camera(K(`${PULP}@16`)).getAttribute('data-count')).toBe('1');
    expect(camera(K(`${PULP}@46`)).getAttribute('data-count')).toBe('1');
    expect(star(K(`${PULP}@16`))).toBeTruthy();
    expect(star(K(`${PULP}@46`))).toBeTruthy();
    // the teeth badge keeps the numbers left to right inside right-to-left text
    expect(row(K(`${PULP}@16`)).querySelector('[data-problem-teeth]')!.getAttribute('dir')).toBe('ltr');
    expect(camera(K(`${PULP}@16`)).getAttribute('aria-label')).toMatch(/16/);
  });
});

describe('an old photo that names no tooth asks "Which tooth is this photo?" once', () => {
  /** An older case: the option on 16 and 46 was one row with these photos; it opens (the upgrade the editor makes when a case opens). */
  async function oldCase(lang: 'en' | 'ar' = 'en') {
    await show(
      [photo('a1'), photo('b1')],
      () => {
        writeTool('teeth', chartOf({ '16': [PULP], '46': [PULP] }));
        useEditor.getState().update((d) => {
          d.pointPhotos = addPointPhoto(addPointPhoto(undefined, K(PULP), 'a1'), K(PULP), 'b1', '46');
          d.widgets.teeth = { ...chartPerTooth({ '16': [PULP], '46': [PULP] }), _auto: (d.widgets.teeth as { _auto: unknown })._auto };
        });
        const up = upgradeRows(current())!;
        useEditor.setState({ c: up });
      },
      lang,
    );
  }
  const question = () => host!.querySelector<HTMLElement>('[data-which-tooth]');

  it('the photo of tooth 46 went to 46; the photo of none waits on the first row with 16 · 46 · Neither', async () => {
    await oldCase();
    expect(thumbs(K(`${PULP}@16`))).toEqual(['a1']);
    expect(thumbs(K(`${PULP}@46`))).toEqual(['b1']);
    const q = row(K(`${PULP}@16`)).querySelector<HTMLElement>('[data-which-tooth]')!;
    expect(q.textContent).toContain('Which tooth is this photo?');
    expect([...q.querySelectorAll('[data-which-tooth-pick]')].map((b) => b.getAttribute('data-which-tooth-pick'))).toEqual(['16', '46']);
    expect(q.querySelector('[data-which-tooth-neither]')!.textContent).toBe('Neither');
    expect(row(K(`${PULP}@46`)).querySelector('[data-which-tooth]')).toBeNull();
    // 44 px targets
    expect(q.querySelector('[data-which-tooth-pick]')!.className).toContain('min-h-11');
  });

  it('one tap on a tooth moves the photo to that tooth\'s row, with the tooth, and the question goes', async () => {
    await oldCase();
    await tap(row(K(`${PULP}@16`)).querySelector('[data-which-tooth-pick="46"]'));
    expect(current().pointPhotos!.points).toEqual({ [K(`${PULP}@46`)]: [{ id: 'b1', t: '46' }, { id: 'a1', t: '46' }] });
    expect(thumbs(K(`${PULP}@46`))).toEqual(['b1', 'a1']);
    expect(camera(K(`${PULP}@16`)).getAttribute('data-count')).toBe('0');
    expect(question()).toBeNull();
    // one undo takes it back
    await act(async () => useEditor.getState().undo());
    expect(question()).not.toBeNull();
  });

  it('"Neither" keeps the photo where it is, and it is not asked about again', async () => {
    await oldCase();
    await tap(row(K(`${PULP}@16`)).querySelector('[data-which-tooth-neither]'));
    expect(current().pointPhotos!.points[K(`${PULP}@16`)]).toEqual([{ id: 'a1' }]);
    expect(question()).toBeNull();
    expect(thumbs(K(`${PULP}@16`))).toEqual(['a1']);
  });

  it('is asked in Arabic too, in Arabic words', async () => {
    await oldCase('ar');
    const q = row(K(`${PULP}@16`)).querySelector<HTMLElement>('[data-which-tooth]')!;
    expect(q.textContent).toContain('عن أي سن هذه الصورة؟');
    expect(q.querySelector('[data-which-tooth-neither]')!.textContent).toBe('لا هذا ولا ذاك');
  });
});
