import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { ToastHost } from '@/ui/overlays';
import { PhotosStep } from './PhotosStep';

/** A stand-in for the photos table, so a delete and its undo really change what the step reads back. */
const store = vi.hoisted(() => ({ rows: [] as PhotoRecord[] }));
const svc = vi.hoisted(() => ({
  deletePhoto: vi.fn(async (id: string) => {
    store.rows = store.rows.filter((p) => p.id !== id);
  }),
  restorePhoto: vi.fn(async (p: PhotoRecord) => {
    store.rows = [...store.rows, p].sort((a, b) => a.order - b.order);
  }),
}));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const photo = (n: number): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: cats[0]!.id, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1,
});

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  svc.deletePhoto.mockClear();
  svc.restorePhoto.mockClear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

async function show(photos: PhotoRecord[], over: Partial<CaseRecord> = {}) {
  store.rows = [...photos];
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({
    c,
    photos,
    loading: false,
    missing: false,
    save: 'idle',
    flush: async () => undefined, // no database in this test: nothing is saved
    refreshPhotos: async () => useEditor.setState({ photos: [...store.rows] }),
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><PhotosStep /><ToastHost /></>));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const q = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
// (Toasts of earlier tests can still be on screen: the newest one is the last.)
const button = (label: string) => q('button').filter((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label).at(-1) as HTMLButtonElement | undefined;
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle();
};
const cardIds = () => q('[id^=photo-]').map((e) => e.id.slice(6));
const roles = () => {
  const c = useEditor.getState().c!;
  return { hero: c.heroId, before: c.beforeIds, after: c.afterIds };
};

describe('the bin on a photo', () => {
  it('every photo has an Edit and a Delete button named after it, and they are visible without hovering', async () => {
    await show([photo(0), photo(1)]);
    for (const n of [0, 1]) {
      const edit = button(`Edit photo: photo${n}.jpg`)!;
      const bin = button(`Delete photo: photo${n}.jpg`)!;
      expect(edit).toBeTruthy();
      expect(bin).toBeTruthy();
      expect(bin.className).not.toContain('opacity-0'); // always visible
      expect(bin.className).toContain('pointer-coarse:size-11'); // 44px on a touch screen
      expect(bin.className).toContain('size-8');
    }
  });

  it('deletes at once (no question), and says so with an Undo', async () => {
    await show([photo(0), photo(1)]);
    await click(button('Delete photo: photo0.jpg'));
    expect(svc.deletePhoto).toHaveBeenCalledWith('p0');
    expect(cardIds()).toEqual(['p1']);
    expect(document.body.textContent).toContain('Photo removed');
    expect(button('Undo')).toBeTruthy();
  });

  it('Undo brings the photo back', async () => {
    await show([photo(0), photo(1)]);
    await click(button('Delete photo: photo0.jpg'));
    await click(button('Undo'));
    expect(svc.restorePhoto).toHaveBeenCalledTimes(1);
    expect(cardIds()).toEqual(['p0', 'p1']);
  });

  it('removes the photo from "beside the name", "before" and "after", and Undo puts it back in each, in its old place', async () => {
    await show([photo(0), photo(1), photo(2)], { heroId: 'p1', beforeIds: ['p0', 'p1', 'p2'], afterIds: ['p2', 'p1'] });
    await click(button('Delete photo: photo1.jpg'));
    expect(roles()).toEqual({ hero: null, before: ['p0', 'p2'], after: ['p2'] });
    await click(button('Undo'));
    expect(roles()).toEqual({ hero: 'p1', before: ['p0', 'p1', 'p2'], after: ['p2', 'p1'] });
    expect(cardIds()).toEqual(['p0', 'p1', 'p2']);
  });

  it('Undo does not overwrite a "beside the name" photo chosen in the meantime', async () => {
    await show([photo(0), photo(1)], { heroId: 'p1' });
    await click(button('Delete photo: photo1.jpg'));
    act(() => useEditor.getState().update((d) => void (d.heroId = 'p0')));
    await click(button('Undo'));
    expect(useEditor.getState().c!.heroId).toBe('p0');
  });

  it('a photo that had no roles comes back without any', async () => {
    await show([photo(0), photo(1)], { heroId: 'p0' });
    await click(button('Delete photo: photo1.jpg'));
    await click(button('Undo'));
    expect(roles()).toEqual({ hero: 'p0', before: [], after: [] });
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show([photo(0), photo(1)]);
    const bin = button('حذف الصورة: photo0.jpg');
    expect(bin).toBeTruthy();
    await click(bin);
    expect(cardIds()).toEqual(['p1']);
  });
});

describe('the Before / After toggles', () => {
  it('stay on the photo with their short names written beside the icons (shown when the tile is wide enough)', async () => {
    await show([photo(0), photo(1)], { beforeIds: ['p0'] });
    const card = q('#photo-p0')[0]!;
    const before = [...card.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Use as a “before” photo')!;
    const after = [...card.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Use as an “after” photo')!;
    expect(before.textContent).toBe('Before');
    expect(after.textContent).toBe('After');
    expect(before.getAttribute('aria-pressed')).toBe('true');
    expect(after.getAttribute('aria-pressed')).toBe('false');
    expect(before.querySelector('span:last-child')!.className).toContain('@[18rem]:inline'); // hidden on a narrow tile, shown on a wide one
    await click(after);
    expect(roles().after).toEqual(['p0']);
  });
});
