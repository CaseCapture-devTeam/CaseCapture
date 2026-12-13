import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBeforeAfterLayout, type CompositeInfo } from '@casecapture/shared';
import i18n from '@/i18n';
import type { PhotoRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost } from '@/ui/overlays';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { installFakeDomCanvas } from './canvasMock';
import BeforeAfterDialog from './BeforeAfterDialog';

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  add: vi.fn(),
  update: vi.fn(async () => undefined),
  ensure: vi.fn(async () => undefined),
  track: vi.fn(async () => undefined),
}));
vi.mock('./useSourceImage', () => {
  let canvas: HTMLCanvasElement | null = null;
  return { useSourceImage: () => ({ status: 'ready', size: { w: 1600, h: 1200 }, preview: (canvas ??= document.createElement('canvas')) }) };
});
// (jsdom cannot make picture addresses.)
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: () => 'blob:test' }));
vi.mock('./composite', async (orig) => ({ ...(await orig<typeof import('./composite')>()), renderComposite: mocks.render }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), addCompositePhoto: mocks.add, updateCompositePhoto: mocks.update }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensure }));

const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;

const cats = photoCategoriesFor(getSpecialty('endo'));
const catIds = cats.map((c) => c.id);
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `photo${n}.jpg`, category: catIds[n % catIds.length]!, order: n, cover: false, w: 1600, h: 1200,
  blob: pic(100 + n), thumb: pic(10 + n), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, hash: `${n}`.repeat(16), ...over,
});
const PHOTOS = [photo(0), photo(1), photo(2), photo(3)];

let root: Root | null = null;
let host: HTMLElement | null = null;
let dom: ReturnType<typeof installFakeDomCanvas>;
let userId: string;
let n = 0;
const onClose = vi.fn();
const onSaved = vi.fn(async () => undefined);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `ba-ui-${++n}`;
  await openUserDb(userId);
  await db.photos.bulkPut(PHOTOS);
  await i18n.changeLanguage('en');
  mocks.render.mockReset();
  mocks.render.mockResolvedValue({ blob: pic(900), thumb: pic(90), w: 2560, h: 956, mime: 'image/jpeg' });
  mocks.add.mockReset();
  mocks.add.mockResolvedValue({ id: 'made' });
  mocks.update.mockClear();
  mocks.ensure.mockReset();
  mocks.ensure.mockResolvedValue(undefined);
  mocks.track.mockClear();
  onClose.mockClear();
  onSaved.mockClear();
  dom = installFakeDomCanvas();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200, toJSON: () => ({}) }) as DOMRect);
});
afterEach(async () => {
  let dialogs = all('[role=dialog]').length;
  for (let i = 0; i < 12 && dialogs > 1; i++) {
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
    dialogs = all('[role=dialog]').length;
  }
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  dom.restore();
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  expect(dialogs, 'a question was left open').toBeLessThanOrEqual(1);
});

type Props = Partial<React.ComponentProps<typeof BeforeAfterDialog>>;
async function open(props: Props = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><BeforeAfterDialog caseId="c1" specialty="endo" photos={PHOTOS} cats={cats} onClose={onClose} onSaved={onSaved} {...props} /><ConfirmHost /></>));
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const button = (label: string) => all('button').find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const must = (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`No button "${label}". Buttons: ${all('button').map((x) => x.getAttribute('aria-label') ?? x.textContent).join(' | ')}`);
  return b;
};
const click = async (el: HTMLElement) => {
  await act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await settle();
};
const ask = (label: string) => {
  const dialogs = all('[role=dialog]');
  return [...dialogs[dialogs.length - 1]!.querySelectorAll('button')].find((x) => x.textContent?.trim() === label) as HTMLButtonElement;
};
const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
const choose = async (id: string, value: string) => {
  await act(async () => {
    const el = select(id);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
};
const type = async (id: string, value: string) => {
  await act(async () => {
    const el = document.getElementById(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};
const create = () => must('Add to the case');

describe('opening the maker', () => {
  it('is prefilled from the case\'s before and after photos, and the category follows the "after" photo', async () => {
    await open({ initialLeftId: 'p2', initialRightId: 'p1' });
    expect(select('ba-before').value).toBe('p2');
    expect(select('ba-after').value).toBe('p1');
    expect(select('ba-category').value).toBe(PHOTOS[1]!.category);
    expect(create().disabled).toBe(false);
  });

  it('with nothing chosen it offers the first two photos', async () => {
    await open();
    expect(select('ba-before').value).toBe('p0');
    expect(select('ba-after').value).toBe('p1');
  });

  it('only real photos are offered as sources (a made picture is not a source) and each carries its category', async () => {
    const made = photo(9, { composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout: defaultBeforeAfterLayout() } });
    await open({ photos: [...PHOTOS, made] });
    const options = [...select('ba-before').querySelectorAll('option')].map((o) => o.value);
    expect(options).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(select('ba-before').querySelector('option')!.textContent).toContain(cats.find((c) => c.id === PHOTOS[0]!.category)!.label);
  });

  it('needs two photos', async () => {
    await open({ photos: [PHOTOS[0]!] });
    expect(document.body.textContent).toContain('Add at least two photos to the case first.');
    expect(create().disabled).toBe(true);
  });

  it('the same photo twice cannot be made into a pair', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await choose('ba-after', 'p0');
    expect(document.body.textContent).toContain('Pick two different photos');
    expect(create().disabled).toBe(true);
  });

  it('Swap exchanges the two photos', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await click(must('Swap the two photos'));
    expect(select('ba-before').value).toBe('p1');
    expect(select('ba-after').value).toBe('p0');
  });
});

describe('making the picture', () => {
  it('creates exactly ONE new photo with the chosen layout, labels and category, and counts one use', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await click(must('One above the other'));
    await type('ba-before-label', 'Day 1');
    await type('ba-after-label', 'Month 6');
    await choose('ba-category', catIds[3]!);
    await click(create());
    expect(mocks.ensure).toHaveBeenCalledWith('c1', { photoIds: ['p0', 'p1'] });
    expect(mocks.render).toHaveBeenCalledTimes(1);
    const layout = mocks.render.mock.calls[0]![2];
    expect(layout).toMatchObject({ orientation: 'stacked', divider: true, showLabels: true, beforeLabel: 'Day 1', afterLabel: 'Month 6' });
    expect(mocks.add).toHaveBeenCalledTimes(1);
    expect(mocks.add).toHaveBeenCalledWith({
      caseId: 'c1',
      category: catIds[3],
      name: 'photo1-before-after.jpg',
      picture: { blob: expect.anything(), thumb: expect.anything(), w: 2560, h: 956, mime: 'image/jpeg' },
      composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout },
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('before_after', 'endo');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the thin divider and the labels can be switched off', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await click(document.getElementById('ba-divider')!);
    await click(document.getElementById('ba-labels')!);
    expect(document.getElementById('ba-before-label')).toBeNull();
    await click(create());
    expect(mocks.render.mock.calls[0]![2]).toMatchObject({ divider: false, showLabels: false });
  });

  it('the default words follow the language: Arabic gets "قبل" and "بعد"', async () => {
    await i18n.changeLanguage('ar');
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    expect((document.getElementById('ba-before-label') as HTMLInputElement).value).toBe('قبل');
    expect((document.getElementById('ba-after-label') as HTMLInputElement).value).toBe('بعد');
    await type('ba-before-label', 'قبل العلاج');
    await click(must('إضافة إلى الحالة'));
    expect(mocks.render.mock.calls[0]![2]).toMatchObject({ beforeLabel: 'قبل العلاج', afterLabel: 'بعد' });
  });

  it('photos that are only small previews are completed first; when that fails nothing is made and the reason is shown', async () => {
    mocks.ensure.mockRejectedValue(new FullPhotosError('offline', 2));
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await click(create());
    expect(mocks.render).not.toHaveBeenCalled();
    expect(mocks.add).not.toHaveBeenCalled();
    expect(all('[role=alert]').map((a) => a.textContent)).toEqual([i18n.t('drive.photos.offline')]);
    expect(onClose).not.toHaveBeenCalled();
    // And it can be tried again.
    expect(create().disabled).toBe(false);
  });

  it('a failure while drawing keeps the maker open with a message', async () => {
    mocks.render.mockRejectedValue(new Error('no memory'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await click(create());
    err.mockRestore();
    expect(all('[role=alert]').map((a) => a.textContent)).toEqual(['Could not make the picture. Please try again.']);
    expect(mocks.add).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows "Making the picture…" while it works', async () => {
    let finish: (v: unknown) => void = () => undefined;
    mocks.render.mockImplementation(() => new Promise((r) => (finish = r)));
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await act(async () => void create().dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(all('[role=status]').some((s) => s.textContent?.includes('Making the picture…'))).toBe(true);
    expect(must('Cancel').disabled).toBe(true);
    await act(async () => finish({ blob: pic(1), thumb: pic(1), w: 10, h: 10, mime: 'image/jpeg' }));
    await settle();
    expect(mocks.add).toHaveBeenCalledTimes(1);
  });
});

describe('changing a made picture', () => {
  const composite: CompositeInfo = {
    kind: 'beforeAfter',
    leftId: 'p2',
    rightId: 'p3',
    layout: { ...defaultBeforeAfterLayout('Then', 'Now'), orientation: 'stacked', divider: false, right: { zoom: 2, panX: 0.5, panY: -0.5 } },
  };
  const made = photo(8, { composite, category: catIds[1]!, name: 'photo3-before-after.jpg' });

  it('opens with the same settings; Save is off until something changes; it updates the SAME photo and adds none', async () => {
    await open({ photos: [...PHOTOS, made], editing: made });
    expect(document.body.textContent).toContain('Edit before / after');
    expect(select('ba-before').value).toBe('p2');
    expect(select('ba-after').value).toBe('p3');
    expect(select('ba-category').value).toBe(catIds[1]);
    expect((document.getElementById('ba-before-label') as HTMLInputElement).value).toBe('Then');
    expect(must('Save changes').disabled).toBe(true);
    await type('ba-after-label', 'Today');
    expect(must('Save changes').disabled).toBe(false);
    await click(must('Save changes'));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    const [id, input] = mocks.update.mock.calls[0] as unknown as [string, { category: string; composite: CompositeInfo }];
    expect(id).toBe('p8');
    expect(input.category).toBe(catIds[1]);
    expect(input.composite).toMatchObject({ leftId: 'p2', rightId: 'p3', layout: { orientation: 'stacked', afterLabel: 'Today', right: { zoom: 2, panX: 0.5, panY: -0.5 } } });
    expect(mocks.add).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the picture being changed is not offered as a source', async () => {
    await open({ photos: [...PHOTOS, made], editing: made });
    expect([...select('ba-before').querySelectorAll('option')].map((o) => o.value)).toEqual(['p0', 'p1', 'p2', 'p3']);
  });
});

describe('leaving', () => {
  it('with nothing changed it closes at once', async () => {
    await open();
    await click(must('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('after a change it asks first', async () => {
    await open();
    await click(must('One above the other'));
    await click(must('Cancel'));
    expect(document.body.textContent).toContain('Discard your changes?');
    expect(onClose).not.toHaveBeenCalled();
    await click(ask('Keep editing'));
    expect(onClose).not.toHaveBeenCalled();
    await click(must('Cancel'));
    await click(ask('Discard changes'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.add).not.toHaveBeenCalled();
  });
});

describe('alignment and Arabic', () => {
  it('each half has a zoom slider and a keyboard-movable area with its own name', async () => {
    await open();
    expect(all('input[type=range]').map((i) => i.id)).toEqual(['ba-zoom-left', 'ba-zoom-right']);
    expect(all('input[type=range]').every((i) => i.getAttribute('dir') === 'ltr')).toBe(true);
    const halves = all('[role=group]').filter((g) => g.tabIndex === 0).map((g) => g.getAttribute('aria-label'));
    expect(halves).toEqual(['Move the Before photo with the arrow keys', 'Move the After photo with the arrow keys']);
  });

  it('zooming a half changes only what is made for that half', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await act(async () => {
      const el = document.getElementById('ba-zoom-right') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '2');
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    await click(create());
    const layout = mocks.render.mock.calls[0]![2];
    expect(layout.right.zoom).toBe(2);
    expect(layout.left.zoom).toBe(1);
  });

  it('Reset alignment puts both halves back', async () => {
    await open({ initialLeftId: 'p0', initialRightId: 'p1' });
    await act(async () => {
      const el = document.getElementById('ba-zoom-left') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '3');
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(must('Reset alignment'));
    await click(create());
    expect(mocks.render.mock.calls[0]![2].left).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });

  it('is fully in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    try {
      await open();
      expect(document.body.textContent).toContain('قبل / بعد');
      expect(button('تبديل الصورتين')).toBeTruthy();
      expect(button('بجانب بعضهما')).toBeTruthy();
      expect(document.getElementById('ba-before')!.closest('div')!.parentElement!.textContent).toContain('صورة «قبل»');
      expect(button('إلغاء')).toBeTruthy();
      expect(button('إضافة إلى الحالة')).toBeTruthy();
    } finally {
      document.documentElement.dir = 'ltr';
    }
  });
});
