import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import type { StageView } from '@/features/cases/journey';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { SharedPhoto } from '../store';
import type { PageData } from './ctx';
import { PhotoBar, photoBarEntries } from './PhotoBar';

/** The photo bar under the case box: order, count, one button per picture, it stays in view, the waiting mark, the camera tile, "All", and nothing at all without pictures. */

let root: Root | null = null;
let host: HTMLElement | null = null;
const sp = getSpecialty('endo');
const cats = photoCategoriesFor(sp);

const photo = (id: string, over: Partial<SharedPhoto> = {}): SharedPhoto => ({ id, blobId: 'b-' + id, w: 4, h: 3, category: cats[0]!.id, thumb: 'data:image/jpeg;base64,AAAA', ...over });
const stage = (id: string, title: string): StageView => ({ id, title }) as StageView;

interface Over {
  before?: string;
  after?: string;
  stages?: StageView[];
  mine?: StageView[];
  open?: PageData['actions']['openPhoto'];
  add?: PageData['actions']['addPhoto'];
  waiting?: (p: SharedPhoto) => string | undefined;
}
function data(photos: SharedPhoto[], over: Over = {}): PageData {
  return {
    c: { photos, specialty: sp, body: { beforeIds: over.before ? [over.before] : [], afterIds: over.after ? [over.after] : [] } },
    view: { journey: { stages: over.stages ?? [] } },
    myStages: over.mine ?? [],
    actions: { openPhoto: over.open ?? vi.fn(), addPhoto: over.add ?? vi.fn(), waitingNote: over.waiting ?? (() => undefined) },
  } as unknown as PageData;
}

async function mount(d: PageData, onAll: () => void = () => undefined) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PhotoBar data={d} onAll={onAll} />));
}
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  await i18n.changeLanguage('en');
});

describe('the photo bar', () => {
  it('lists before and after first, then the categories, then the pictures of the stages', () => {
    const list = [
      photo('s1', { stageId: 'p:1', role: 'after' }),
      photo('c1', { category: cats[1]!.id }),
      photo('s0', { stageId: 'p:1', role: 'before' }),
      photo('a', { category: cats[0]!.id }),
      photo('b', { category: cats[0]!.id }),
    ];
    const entries = photoBarEntries({ photos: list, body: { beforeIds: ['b'], afterIds: ['a'] } as never, specialty: sp }, [stage('p:1', 'Surgery')], { before: 'Before', after: 'After' });
    expect(entries.map((e) => e.photo.id)).toEqual(['b', 'a', 'c1', 's0', 's1']);
    expect(entries.map((e) => e.what)).toEqual(['Before', 'After', cats[1]!.label, 'Surgery', 'Surgery']);
  });

  it('draws nothing for a case without pictures', async () => {
    await mount(data([]));
    expect(q('[data-testid="photo-bar"]')).toBeNull();
  });

  it('stays in view like the editor\'s reference strip: sticky, translucent, below the phone\'s safe area, with 48px pictures', async () => {
    await mount(data([photo('a')]));
    const bar = q('[data-testid="photo-bar"]')!;
    for (const c of ['sticky', 'top-[env(safe-area-inset-top)]', 'md:top-0', 'z-[var(--z-sticky)]', 'bg-bg/90', 'backdrop-blur']) expect(bar.className).toContain(c);
    expect(q('[data-photo="a"]')!.className).toContain('size-12');
    expect(bar.getAttribute('data-tour')).toBe('photo-bar');
  });

  it('shows the count and one button per picture in a row that scrolls sideways, each opening the lightbox at its own place', async () => {
    const open = vi.fn();
    await mount(data([photo('a'), photo('b'), photo('c')], { open }));
    expect(q('[data-testid="photo-bar-count"]')!.textContent).toBe('3 photos');
    const row = q('[data-testid="photo-bar"] ul')!;
    expect(row.className).toContain('overflow-x-auto');
    expect(row.className).toContain('no-scrollbar');
    const tiles = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="photo-bar"] button[data-photo]')];
    expect(tiles).toHaveLength(3);
    expect(tiles.every((t) => t.querySelector('img')!.getAttribute('loading') === 'lazy')).toBe(true);
    await act(async () => tiles[2]!.click());
    expect(open.mock.calls[0]![0]).toHaveLength(3);
    expect(open.mock.calls[0]![1]).toBe(2);
  });

  it('keeps the waiting mark on a colleague\'s picture, in words for a screen reader too', async () => {
    await mount(data([photo('a'), photo('w', { waiting: true })], { waiting: (p) => (p.waiting ? 'Waiting for Dr. Lead' : undefined) }));
    const mine = q('[data-photo="w"]')!;
    expect(mine.hasAttribute('data-waiting')).toBe(true);
    expect(mine.getAttribute('aria-label')).toContain('Waiting for Dr. Lead');
    expect(q('[data-photo="a"]')!.hasAttribute('data-waiting')).toBe(false);
  });

  it('ends with "All" (a 44px target) that opens the full grid, and says the count in Arabic words', async () => {
    const onAll = vi.fn();
    await i18n.changeLanguage('ar');
    await mount(data([photo('a'), photo('b')]), onAll);
    expect(q('[data-testid="photo-bar-count"]')!.textContent).toBe('صورتان');
    const all = q('[data-testid="photo-bar-all"]')!;
    expect(all.textContent).toBe('الكل');
    expect(all.className).toContain('min-h-11');
    expect(all.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    await act(async () => all.click());
    expect(onAll).toHaveBeenCalledTimes(1);
  });

  it('a missing thumbnail shows an icon in a box of the same size (nothing moves when pictures load)', async () => {
    await mount(data([photo('a', { thumb: '' })]));
    const tile = q('[data-photo="a"]')!;
    expect(tile.querySelector('img')).toBeNull();
    expect(tile.querySelector('svg')).not.toBeNull();
    expect(tile.className).toContain('size-12');
  });
});

describe('the camera tile of a colleague who owns stages', () => {
  it('is not there for someone who owns none', async () => {
    await mount(data([photo('a')]));
    expect(q('[data-testid="photo-bar-add"]')).toBeNull();
  });

  it('goes straight to the stage when there is one', async () => {
    const add = vi.fn();
    const mine = stage('p:1', 'Surgery');
    await mount(data([photo('a')], { mine: [mine], add }));
    const tile = q('[data-testid="photo-bar-add"]')!;
    expect(tile.getAttribute('aria-label')).toBe('Add a photo to Surgery');
    expect(tile.className).toContain('size-12');
    await act(async () => tile.click());
    expect(add).toHaveBeenCalledWith(mine);
  });

  it('asks which stage first when there are several', async () => {
    const add = vi.fn();
    const stages = [stage('p:1', 'Surgery'), stage('p:2', 'Prosthetics')];
    await mount(data([photo('a')], { mine: stages, add }));
    await act(async () => {
      const t = q('[data-testid="photo-bar-add"]')!;
      t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: false }));
      t.click();
    });
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(['Add a photo to Surgery', 'Add a photo to Prosthetics']);
    await act(async () => items[1]!.click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(add).toHaveBeenCalledWith(stages[1]);
  });
});
