import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBeforeAfterLayout, identityRecipe } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { LightboxHost, useLightbox } from '@/ui/Lightbox';
import { PhotosStep } from './PhotosStep';

const seen = vi.hoisted(() => ({ editor: [] as { photoId: string; specialty: string; onSaved: () => unknown; onClose: () => void }[], maker: [] as Record<string, unknown>[] }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({
  default: (p: { photo: { id: string }; specialty: string; onSaved: () => unknown; onClose: () => void }) => {
    seen.editor.push({ photoId: p.photo.id, specialty: p.specialty, onSaved: p.onSaved, onClose: p.onClose });
    return <div data-testid="editor">{p.photo.id}</div>;
  },
}));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({
  default: (p: Record<string, unknown> & { editing?: { id: string } | null; initialLeftId?: string | null; initialRightId?: string | null }) => {
    seen.maker.push(p);
    return <div data-testid="maker">{`${p.editing?.id ?? 'new'}|${p.initialLeftId ?? '-'}|${p.initialRightId ?? '-'}`}</div>;
  },
}));
// (jsdom cannot make picture addresses; the size of the picture makes a different address for each.)
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: { size: number }) => (b ? `blob:${b.size}` : undefined) }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
const cats = photoCategoriesFor(getSpecialty('endo'));
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: cats[0]!.id, order: n, cover: false, w: 4, h: 3,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
const refresh = vi.fn(async () => undefined);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  seen.editor.length = 0;
  seen.maker.length = 0;
  refresh.mockClear();
});
afterEach(async () => {
  act(() => useLightbox.getState().close());
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
});

async function show(photos: PhotoRecord[], over: Partial<CaseRecord> = {}) {
  const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', ...over };
  useEditor.setState({ c, photos, loading: false, missing: false, refreshPhotos: refresh as never });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><PhotosStep /><LightboxHost /></>));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const q = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const button = (label: string) => q('button').find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle();
};

describe('Edit on a photo card', () => {
  it('every card has an Edit button named after its photo', async () => {
    await show([photo(0), photo(1)]);
    expect(button('Edit photo: photo0.jpg')).toBeTruthy();
    expect(button('Edit photo: photo1.jpg')).toBeTruthy();
  });

  it('opens the editor for that photo (the editor chunk loads on demand) and closes it again', async () => {
    await show([photo(0), photo(1)]);
    expect(q('[data-testid=editor]')).toHaveLength(0);
    await click(button('Edit photo: photo1.jpg'));
    expect(q('[data-testid=editor]').map((e) => e.textContent)).toEqual(['p1']);
    expect(seen.editor.at(-1)).toMatchObject({ photoId: 'p1', specialty: 'endo' });
    await act(async () => seen.editor.at(-1)!.onClose());
    await settle();
    expect(q('[data-testid=editor]')).toHaveLength(0);
  });

  it('after a save the photo list is read again', async () => {
    await show([photo(0)]);
    await click(button('Edit photo: photo0.jpg'));
    await act(async () => void (await seen.editor.at(-1)!.onSaved()));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows an "Edited" badge only on photos that were edited, and a before/after badge on made pictures', async () => {
    const edited = photo(1, { orig: pic(900), edit: identityRecipe() });
    const made = photo(2, { composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout: defaultBeforeAfterLayout() } });
    await show([photo(0), edited, made]);
    const cards = q('[id^=photo-]');
    const badgesOf = (id: string) => [...cards.find((c) => c.id === `photo-${id}`)!.querySelectorAll('span')].map((s) => s.textContent);
    expect(badgesOf('p0')).not.toContain('Edited');
    expect(badgesOf('p1')).toContain('Edited');
    expect(badgesOf('p2')).toContain('Before/after');
    expect(badgesOf('p2')).not.toContain('Edited');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show([photo(0, { orig: pic(9), edit: identityRecipe() }), photo(1)]);
    expect(button('تعديل الصورة: photo0.jpg')).toBeTruthy();
    expect(q('[id^=photo-]')[0]!.textContent).toContain('معدَّلة');
    expect(button('صنع صورة قبل/بعد')).toBeTruthy();
  });
});

describe('Make before/after', () => {
  it('is offered once there are two real photos, and not before', async () => {
    await show([photo(0)]);
    expect(button('Make before/after')).toBeUndefined();
    await act(async () => root!.unmount());
    host!.remove();
    await show([photo(0), photo(1, { composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p0', layout: defaultBeforeAfterLayout() } })]);
    // A made picture is not a source: still only one real photo.
    expect(button('Make before/after')).toBeUndefined();
  });

  it('fills in the case\'s "before" and "after" photos', async () => {
    await show([photo(0), photo(1), photo(2)], { beforeIds: ['p2'], afterIds: ['p0'] });
    await click(button('Make before/after'));
    expect(q('[data-testid=maker]').map((e) => e.textContent)).toEqual(['new|p2|p0']);
  });

  it('with no roles chosen it opens empty and the maker picks the first two', async () => {
    await show([photo(0), photo(1)]);
    await click(button('Make before/after'));
    expect(q('[data-testid=maker]').map((e) => e.textContent)).toEqual(['new|-|-']);
  });

  it('roles that point at photos that are gone are ignored', async () => {
    await show([photo(0), photo(1)], { beforeIds: ['gone'], afterIds: ['p1'] });
    await click(button('Make before/after'));
    expect(q('[data-testid=maker]').map((e) => e.textContent)).toEqual(['new|-|p1']);
  });

  it('a made picture is edited in the maker while both of its photos are still there, else as a plain picture', async () => {
    const made = photo(5, { composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout: defaultBeforeAfterLayout() } });
    await show([photo(0), photo(1), made]);
    expect(button('Edit before/after: photo5.jpg')).toBeTruthy();
    await click(button('Edit before/after: photo5.jpg'));
    expect(q('[data-testid=maker]').map((e) => e.textContent)).toEqual(['p5|-|-']);
    expect(q('[data-testid=editor]')).toHaveLength(0);

    await act(async () => root!.unmount());
    host!.remove();
    seen.maker.length = 0;
    await show([photo(0), made]);
    await click(button('Edit before/after: photo5.jpg'));
    expect(q('[data-testid=maker]')).toHaveLength(0);
    expect(q('[data-testid=editor]').map((e) => e.textContent)).toEqual(['p5']);
  });
});

describe('the photo menu', () => {
  const openMenu = async (name: string) => {
    const trigger = q('button').find((b) => b.getAttribute('aria-label') === 'Photo options' && b.closest('[id^=photo-]')!.textContent!.includes(name))!;
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    });
    await settle();
    return q('[role=menuitem]').map((i) => i.textContent);
  };

  it('a plain photo keeps only "Before/after with this photo": Edit, Delete and moving are not in the menu any more', async () => {
    await show([photo(0), photo(1)]);
    const items = await openMenu('photo0.jpg');
    expect(items).toEqual(['Before/after with this photo']);
  });

  it('with nothing left to offer there is no menu button at all', async () => {
    await show([photo(0)]); // one real photo: no pair can be made
    expect(q('button').some((b) => b.getAttribute('aria-label') === 'Photo options')).toBe(false);
    expect(button('Edit photo: photo0.jpg')).toBeTruthy();
    expect(button('Delete photo: photo0.jpg')).toBeTruthy();
  });

  it('a made picture can be edited as a pair or as a plain picture, and cannot start another pair', async () => {
    const made = photo(5, { composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout: defaultBeforeAfterLayout() } });
    await show([photo(0), photo(1), made]);
    const items = await openMenu('photo5.jpg');
    expect(items).toEqual(expect.arrayContaining(['Edit before/after', 'Edit as a picture']));
    expect(items).not.toContain('Before/after with this photo');
    const plain = q('[role=menuitem]').find((i) => i.textContent === 'Edit as a picture')!;
    await act(async () => {
      plain.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      plain.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    await settle();
    expect(q('[data-testid=editor]').map((e) => e.textContent)).toEqual(['p5']);
  });

  it('"Before/after with this photo" opens the maker with this photo in the slot that fits its role', async () => {
    await show([photo(0), photo(1), photo(2)], { beforeIds: ['p0'], afterIds: ['p1'] });
    await openMenu('photo2.jpg');
    const item = q('[role=menuitem]').find((i) => i.textContent === 'Before/after with this photo')!;
    await act(async () => {
      item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
    await settle();
    expect(q('[data-testid=maker]').map((e) => e.textContent)).toEqual(['new|p2|p1']);
  });
});

describe('the photo viewer', () => {
  const openViewer = async (name: string) => {
    await click(button(`View: ${name}`));
  };

  it('has Edit, which closes the viewer and opens the editor on that photo', async () => {
    await show([photo(0), photo(1)]);
    await openViewer('photo1.jpg');
    const edit = q('[role=dialog] button').find((b) => b.textContent === 'Edit photo');
    expect(edit).toBeTruthy();
    await click(edit);
    expect(useLightbox.getState().index).toBe(-1);
    expect(q('[data-testid=editor]').map((e) => e.textContent)).toEqual(['p1']);
  });

  it('an edited photo offers Show original / Show edited; others do not', async () => {
    await show([photo(0), photo(1, { orig: pic(900), edit: identityRecipe() })]);
    await openViewer('photo0.jpg');
    expect(q('[role=dialog] button').some((b) => b.textContent === 'Show original')).toBe(false);
    act(() => useLightbox.getState().close());
    await settle();
    await openViewer('photo1.jpg');
    const img = () => q('[role=dialog] img')[0] as HTMLImageElement;
    expect(img().getAttribute('src')).toBe('blob:101');
    await click(q('[role=dialog] button').find((b) => b.textContent === 'Show original'));
    expect(img().getAttribute('src')).toBe('blob:900');
    expect(q('[role=dialog] button').find((b) => b.textContent === 'Show edited')!.getAttribute('aria-pressed')).toBe('true');
    await click(q('[role=dialog] button').find((b) => b.textContent === 'Show edited'));
    expect(img().getAttribute('src')).toBe('blob:101');
  });
});
