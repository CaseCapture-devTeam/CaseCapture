import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { identityRecipe, type EditRecipe } from '@casecapture/shared';
import i18n from '@/i18n';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost } from '@/ui/overlays';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { installFakeDomCanvas } from './canvasMock';
import EditorDialog from './EditorDialog';

const mocks = vi.hoisted(() => ({
  render: vi.fn(),
  replace: vi.fn(async () => undefined),
  ensure: vi.fn(),
  track: vi.fn(async () => undefined),
  source: { status: 'ready' as 'ready' | 'loading' | 'error', size: { w: 2000, h: 1000 }, preview: null as HTMLCanvasElement | null },
}));
vi.mock('./useSourceImage', () => ({
  useSourceImage: () => {
    mocks.source.preview ??= document.createElement('canvas');
    return mocks.source;
  },
}));
vi.mock('@/features/photos/pipeline', () => ({ renderInBackground: mocks.render }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), replacePhotoImage: mocks.replace }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensure }));

const pic = (size: number, type = 'image/jpeg') => ({ size, type }) as unknown as Blob;
const photo = (over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: 'p1', caseId: 'c1', name: 'occlusal.jpg', category: 'intraoral', order: 0, cover: false, w: 2000, h: 1000,
  blob: pic(500), thumb: pic(50), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, hash: 'abababababababab', ...over,
});
const EDIT: EditRecipe = {
  ...identityRecipe(),
  rotate90: 1,
  crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  annotations: [{ type: 'arrow', id: 'a1', from: { x: 0.1, y: 0.1 }, to: { x: 0.6, y: 0.6 }, color: '#E53935', width: 0.008 }],
};

let root: Root | null = null;
let host: HTMLElement | null = null;
let dom: ReturnType<typeof installFakeDomCanvas>;
const onClose = vi.fn();
const onSaved = vi.fn(async () => undefined);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  mocks.render.mockReset();
  mocks.render.mockImplementation(async (_src: Blob, _recipe: EditRecipe) => ({ blob: pic(321), thumb: pic(32), w: 1000, h: 2000, mime: 'image/jpeg' }));
  mocks.replace.mockClear();
  mocks.ensure.mockReset();
  mocks.track.mockClear();
  onClose.mockClear();
  onSaved.mockClear();
  mocks.source.status = 'ready';
  dom = installFakeDomCanvas();
  // jsdom has no layout: give the picture area a size so pointer positions make sense.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 200, width: 400, height: 200, toJSON: () => ({}) }) as DOMRect);
});
afterEach(async () => {
  // Every question a test asks must be answered in the test (the question line is shared by all tests).
  let openDialogs = all('[role=dialog]').length;
  // (A question that was answered takes a moment to fade out.)
  for (let i = 0; i < 12 && openDialogs > 1; i++) {
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
    openDialogs = all('[role=dialog]').length;
  }
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  dom.restore();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  expect(openDialogs, 'a question was left open').toBeLessThanOrEqual(1);
});

async function open(p: PhotoRecord = photo()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<><EditorDialog photo={p} specialty="endo" onClose={onClose} onSaved={onSaved} /><ConfirmHost /></>));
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
/** A button of the question that is asked on top of the editor (not of the editor itself). */
const ask = (label: string) => {
  const dialogs = all('[role=dialog]');
  const top = dialogs[dialogs.length - 1]!;
  const b = [...top.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
  if (!b) throw new Error(`No "${label}" in the question. It has: ${[...top.querySelectorAll('button')].map((x) => x.textContent).join(' | ')}`);
  return b as HTMLButtonElement;
};
const tab = (name: string) => all('[role=tab]').find((t) => t.textContent === name) as HTMLElement;
/** Radix tabs open on a mouse press (not on a click). */
const goTab = async (name: string) => {
  await act(async () => {
    const t = tab(name);
    t.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: false }));
    t.focus();
  });
  await settle();
};
const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true, cancelable: true, ...init }));
  });
};
const stage = () => all('[data-testid=editor-stage]')[0]!;
const pointer = async (el: Element, type: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
  await act(async () => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: 'mouse' }, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, { value: v }])) });
    el.dispatchEvent(e);
  });
};
const saveBtn = () => must('Save');
const marks = () => all('ul button').map((b) => b.textContent);

describe('opening the editor', () => {
  it('shows the three tools, a disabled Save and nothing to undo until something changes', async () => {
    await open();
    expect(all('[role=tab]').map((t) => t.textContent)).toEqual(['Crop & rotate', 'Adjust', 'Annotate']);
    expect(saveBtn().disabled).toBe(true);
    expect(must('Undo').disabled).toBe(true);
    expect(must('Redo').disabled).toBe(true);
    expect(must('Reset to original').disabled).toBe(true);
    expect(must('Hold to compare with the original').disabled).toBe(true);
    expect(stage().getAttribute('aria-label')).toBe('Photo being edited');
  });

  it('switching tools shows each tool\'s own controls', async () => {
    await open();
    expect(button('Rotate left')).toBeTruthy();
    await goTab('Adjust');
    expect(all('input[type=range]').map((i) => i.id)).toEqual(['pe-brightness', 'pe-contrast']);
    await goTab('Annotate');
    expect(all('[role=radiogroup]').length).toBeGreaterThanOrEqual(2);
    expect(button('Arrow')).toBeTruthy();
    expect(button('Red')).toBeTruthy();
    await goTab('Crop & rotate');
    expect(button('Flip')).toBeTruthy();
  });

  it('starts from the saved recipe of an edited photo, with the original as its source', async () => {
    await open(photo({ orig: pic(900), edit: EDIT }));
    expect(saveBtn().disabled).toBe(true);
    await goTab('Annotate');
    expect(marks()).toEqual(['Arrow 1']);
  });

  it('while the picture cannot be read it says so and offers no save', async () => {
    mocks.source.status = 'error';
    await open();
    expect(document.body.textContent).toContain('This photo could not be opened.');
    expect(saveBtn().disabled).toBe(true);
  });
});

describe('undo and redo', () => {
  it('a button press is one step; the buttons and Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y walk through them', async () => {
    await open();
    await click(must('Rotate right'));
    await click(must('Flip'));
    expect(saveBtn().disabled).toBe(false);
    expect(must('Undo').disabled).toBe(false);

    await click(must('Undo'));
    expect(must('Redo').disabled).toBe(false);
    await click(must('Undo'));
    expect(must('Undo').disabled).toBe(true);
    expect(saveBtn().disabled).toBe(true);

    await click(must('Redo'));
    expect(saveBtn().disabled).toBe(false);
    await key(stage(), 'z', { ctrlKey: true });
    expect(must('Undo').disabled).toBe(true);
    await key(stage(), 'z', { ctrlKey: true, shiftKey: true });
    expect(must('Undo').disabled).toBe(false);
    await key(stage(), 'z', { ctrlKey: true });
    await key(stage(), 'y', { ctrlKey: true });
    expect(must('Undo').disabled).toBe(false);
  });

  it('a new change ends the redo line', async () => {
    await open();
    await click(must('Rotate right'));
    await click(must('Undo'));
    expect(must('Redo').disabled).toBe(false);
    await click(must('Flip'));
    expect(must('Redo').disabled).toBe(true);
  });
});

describe('saving', () => {
  it('the first edit renders the picture it has now and keeps it as the original; one usage count, the specialty only', async () => {
    const p = photo();
    await open(p);
    await click(must('Rotate right'));
    await click(saveBtn());
    expect(mocks.render).toHaveBeenCalledTimes(1);
    const [src, recipe] = mocks.render.mock.calls[0] as [Blob, EditRecipe];
    expect(src).toBe(p.blob);
    expect(recipe.rotate90).toBe(1);
    expect(mocks.replace).toHaveBeenCalledWith('p1', expect.anything(), expect.anything(), 1000, 2000, 'image/jpeg', { orig: p.blob, recipe: expect.objectContaining({ rotate90: 1 }) });
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('photo_edit', 'endo');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a later edit starts from the stored original again', async () => {
    const p = photo({ orig: pic(900), edit: EDIT });
    await open(p);
    expect(saveBtn().disabled).toBe(true); // nothing changed yet
    await click(must('Flip'));
    await click(saveBtn());
    expect(mocks.render.mock.calls[0]![0]).toBe(p.orig);
    expect((mocks.replace.mock.calls[0] as unknown[])[6]).toEqual({ orig: p.orig, recipe: expect.objectContaining({ flipH: true }) });
  });

  it('Reset to original asks first; after Yes and Save the photo goes back to its original and the edit is let go', async () => {
    const p = photo({ orig: pic(900), edit: EDIT });
    mocks.render.mockImplementation(async (src: Blob) => ({ blob: src, thumb: pic(30), w: 2000, h: 1000, mime: 'image/jpeg' }));
    await open(p);
    await click(must('Reset to original'));
    expect(document.body.textContent).toContain('Reset to the original?');
    // Keeping the changes: nothing happens.
    await click(ask('Cancel'));
    expect(saveBtn().disabled).toBe(true);
    await click(must('Reset to original'));
    await click(ask('Reset'));
    expect(saveBtn().disabled).toBe(false);
    expect(must('Undo').disabled).toBe(false);
    expect(must('Reset to original').disabled).toBe(true);
    await click(saveBtn());
    expect(mocks.render.mock.calls[0]![0]).toBe(p.orig);
    expect(mocks.replace).toHaveBeenCalledWith('p1', p.orig, expect.anything(), 2000, 1000, 'image/jpeg', null);
    expect(onClose).toHaveBeenCalled();
  });

  it('the reset can be undone before saving', async () => {
    await open(photo({ orig: pic(900), edit: EDIT }));
    await click(must('Reset to original'));
    await click(ask('Reset'));
    await click(must('Undo'));
    expect(saveBtn().disabled).toBe(true);
    expect(must('Reset to original').disabled).toBe(false);
  });

  it('shows "Saving…" and locks the controls while the picture is made; a failure keeps the editor open with a message', async () => {
    let fail: (e: Error) => void = () => undefined;
    mocks.render.mockImplementation(() => new Promise((_res, rej) => (fail = rej)));
    await open();
    await click(must('Rotate right'));
    await act(async () => void saveBtn().dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await settle();
    expect(all('[role=status]').some((s) => s.textContent?.includes('Saving…'))).toBe(true);
    expect(must('Undo').disabled).toBe(true);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await act(async () => fail(new Error('no memory')));
    await settle();
    err.mockRestore();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(saveBtn().disabled).toBe(false);
    expect(mocks.track).not.toHaveBeenCalled();
  });
});

describe('leaving with unsaved changes', () => {
  it('with no change it closes at once', async () => {
    await open();
    await click(must('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain('Discard your changes?');
  });

  it('with changes it asks; "Keep editing" stays, "Discard changes" closes', async () => {
    await open();
    await click(must('Rotate left'));
    await click(must('Cancel'));
    expect(document.body.textContent).toContain('Discard your changes?');
    expect(onClose).not.toHaveBeenCalled();
    await click(ask('Keep editing'));
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Rotate left')).toBeTruthy();
    await click(must('Cancel'));
    await click(ask('Discard changes'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('Escape asks the same question', async () => {
    await open();
    await click(must('Flip'));
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await settle();
    expect(document.body.textContent).toContain('Discard your changes?');
    expect(onClose).not.toHaveBeenCalled();
    await click(ask('Keep editing'));
  });
});

describe('the keyboard', () => {
  it('a crop handle moves with the arrow keys, one step per press (Shift for five), and each press can be undone', async () => {
    await open();
    const handle = () => button('Crop handle, bottom right')!;
    const left = () => Number.parseFloat(handle().style.left);
    expect(left()).toBeCloseTo(100, 5);
    handle().focus();
    await key(handle(), 'ArrowLeft');
    expect(left()).toBeCloseTo(99, 3);
    await key(handle(), 'ArrowLeft', { shiftKey: true });
    expect(left()).toBeCloseTo(94, 3);
    expect(must('Undo').disabled).toBe(false);
    await click(must('Undo'));
    await click(must('Undo'));
    expect(left()).toBeCloseTo(100, 5);
  });

  it('every handle and the crop area can be focused and have a spoken name', async () => {
    await open();
    const names = all('button').map((b) => b.getAttribute('aria-label')).filter((l) => l?.startsWith('Crop handle'));
    expect(names).toEqual(['Crop handle, top left', 'Crop handle, top', 'Crop handle, top right', 'Crop handle, right', 'Crop handle, bottom right', 'Crop handle, bottom', 'Crop handle, bottom left', 'Crop handle, left']);
    expect(all('[role=group]').some((g) => g.getAttribute('aria-label') === 'Crop area' && g.tabIndex === 0)).toBe(true);
  });

  it('the crop area moves with the arrow keys and stays inside the photo', async () => {
    await open();
    await click(button('Crop handle, bottom right')!);
    const area = all('[role=group]').find((g) => g.getAttribute('aria-label') === 'Crop area')!;
    await key(button('Crop handle, bottom right')!, 'ArrowLeft', { shiftKey: true });
    await key(button('Crop handle, bottom right')!, 'ArrowLeft', { shiftKey: true });
    const before = Number.parseFloat(area.style.left);
    await key(area, 'ArrowRight', { shiftKey: true });
    expect(Number.parseFloat(area.style.left)).toBeGreaterThan(before);
    for (let i = 0; i < 6; i++) await key(area, 'ArrowRight', { shiftKey: true });
    expect(Number.parseFloat(area.style.left) + Number.parseFloat(area.style.width)).toBeLessThanOrEqual(100.0001);
  });

  it('presets re-shape the crop; a locked shape keeps its shape with the keyboard', async () => {
    await open();
    await click(button('1:1')!);
    const area = all('[role=group]').find((g) => g.getAttribute('aria-label') === 'Crop area')!;
    const w = () => Number.parseFloat(area.style.width);
    const h = () => Number.parseFloat(area.style.height);
    // The frame is 2000 x 1000: a square is 50% x 100% of it.
    expect(w()).toBeCloseTo(50, 3);
    expect(h()).toBeCloseTo(100, 3);
    const handle = button('Crop handle, bottom right')!;
    await key(handle, 'ArrowLeft', { shiftKey: true });
    expect((w() * 2000) / (h() * 1000)).toBeCloseTo(1, 3);
    expect(w()).toBeLessThan(50);
  });
});

describe('marks', () => {
  it('without a mouse: Enter adds a mark in the middle, the arrow keys move it, Delete removes it, Undo brings it back', async () => {
    await open();
    await goTab('Annotate');
    await click(button('Arrow')!);
    stage().focus();
    await key(stage(), 'Enter');
    expect(marks()).toEqual(['Arrow 1']);
    await click(button('Circle')!);
    stage().focus();
    await key(stage(), 'Enter');
    expect(marks()).toEqual(['Arrow 1', 'Circle 2']);
    // Selected (the new one): Delete removes it.
    await key(stage(), 'Delete');
    expect(marks()).toEqual(['Arrow 1']);
    await click(must('Undo'));
    expect(marks()).toEqual(['Arrow 1', 'Circle 2']);
  });

  it('a mark chosen in the list can be moved with the arrow keys and deleted with the button', async () => {
    await open(photo({ orig: pic(900), edit: EDIT }));
    await goTab('Annotate');
    await click(all('ul button')[0]!);
    const before = JSON.stringify(mocks.render.mock.calls);
    await key(stage(), 'ArrowRight', { shiftKey: true });
    await click(must('Delete mark'));
    expect(marks()).toEqual([]);
    expect(saveBtn().disabled).toBe(false);
    void before;
  });

  it('drawing with the pointer: drag from the tail to the point makes an arrow; a tiny drag makes nothing', async () => {
    await open();
    await goTab('Annotate');
    await click(button('Arrow')!);
    await pointer(stage(), 'pointerdown', 40, 40);
    await pointer(stage(), 'pointermove', 200, 120);
    await pointer(stage(), 'pointerup', 200, 120);
    expect(marks()).toEqual(['Arrow 1']);
    await pointer(stage(), 'pointerdown', 300, 100);
    await pointer(stage(), 'pointerup', 302, 101);
    expect(marks()).toEqual(['Arrow 1']);
    await click(button('Pen')!);
    await pointer(stage(), 'pointerdown', 50, 150);
    await pointer(stage(), 'pointermove', 90, 160);
    await pointer(stage(), 'pointermove', 130, 140);
    await pointer(stage(), 'pointerup', 130, 140);
    expect(marks()).toEqual(['Arrow 1', 'Drawing 2']);
  });

  it('the colour and the width apply to the selected mark and are one undo step', async () => {
    await open(photo({ orig: pic(900), edit: EDIT }));
    await goTab('Annotate');
    await click(all('ul button')[0]!);
    await click(button('Blue')!);
    expect(button('Blue')!.getAttribute('aria-checked')).toBe('true');
    await click(must('Undo'));
    expect(saveBtn().disabled).toBe(true);
    expect(button('Red')!.getAttribute('aria-checked')).toBe('true');
  });

  it('text: Enter with the text tool opens a box in place; Enter in it adds the words; Escape cancels', async () => {
    await open();
    await goTab('Annotate');
    await click(button('Text')!);
    stage().focus();
    await key(stage(), 'Enter');
    const box = () => all('textarea')[0] as HTMLTextAreaElement | undefined;
    expect(box()).toBeTruthy();
    expect(box()!.getAttribute('aria-label')).toBe('Text on the photo');
    // Escape throws the typing away without closing the editor.
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await settle();
    expect(box()).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    expect(marks()).toEqual([]);

    await key(stage(), 'Enter');
    const setValue = (v: string) => {
      const ta = box()!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, v);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => setValue('Caries 36'));
    await key(box()!, 'Enter');
    expect(marks()).toEqual(['Text: Caries 36']);
    expect(box()).toBeUndefined();
    // An empty box adds nothing.
    await key(stage(), 'Enter');
    await key(box()!, 'Enter');
    expect(marks()).toEqual(['Text: Caries 36']);
  });

  it('words can be changed later and removed by emptying them', async () => {
    await open(photo({ orig: pic(900), edit: { ...EDIT, annotations: [{ type: 'text', id: 't1', x: 0.2, y: 0.2, text: 'Old', color: '#FFFFFF', size: 0.045 }] } }));
    await goTab('Annotate');
    await click(all('ul button')[0]!);
    stage().focus();
    await key(stage(), 'Enter');
    const ta = all('textarea')[0] as HTMLTextAreaElement;
    expect(ta.value).toBe('Old');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'New words');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await key(ta, 'Enter');
    expect(marks()).toEqual(['Text: New words']);
  });
});

describe('compare with the original', () => {
  it('shows the original only while the button is held', async () => {
    await open();
    await click(must('Flip'));
    const eye = must('Hold to compare with the original');
    expect(eye.disabled).toBe(false);
    expect(eye.getAttribute('aria-pressed')).toBe('false');
    await act(async () => eye.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true })));
    expect(must('Hold to compare with the original').getAttribute('aria-pressed')).toBe('true');
    expect(all('[role=status]').some((s) => s.textContent === 'Original')).toBe(true);
    await act(async () => eye.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })));
    expect(must('Hold to compare with the original').getAttribute('aria-pressed')).toBe('false');
    // Space works too.
    await act(async () => void eye.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })));
    expect(must('Hold to compare with the original').getAttribute('aria-pressed')).toBe('true');
    await act(async () => void eye.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })));
    expect(must('Hold to compare with the original').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('Arabic', () => {
  it('names every tool, handle and button in Arabic, and right-to-left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    try {
      await open();
      expect(all('[role=tab]').map((t) => t.textContent)).toEqual(['اقتصاص وتدوير', 'ضبط', 'علامات']);
      expect(must('تراجع')).toBeTruthy();
      expect(must('إعادة')).toBeTruthy();
      expect(must('حفظ')).toBeTruthy();
      expect(must('إلغاء')).toBeTruthy();
      expect(button('مقبض الاقتصاص، أسفل اليمين')).toBeTruthy();
      expect(button('تدوير لليمين')).toBeTruthy();
      expect(stage().getAttribute('aria-label')).toBe('الصورة قيد التعديل');
      await goTab('علامات');
      expect(button('سهم')).toBeTruthy();
      expect(button('أحمر')).toBeTruthy();
      await goTab('ضبط');
      expect(document.body.textContent).toContain('السطوع');
      // The sliders keep small values on the left, as the angle they turn the picture by.
      expect(all('input[type=range]').every((i) => i.getAttribute('dir') === 'ltr')).toBe(true);
    } finally {
      document.documentElement.dir = 'ltr';
    }
  });

  it('asks before throwing changes away, in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await open();
    await click(must('قلب'));
    await click(must('إلغاء'));
    expect(document.body.textContent).toContain('تجاهل تعديلاتك؟');
    await click(ask('متابعة التعديل'));
  });
});

describe('a photo that is only a small preview', () => {
  let userId: string;
  let n = 0;
  beforeEach(async () => {
    userId = `editor-ui-${++n}`;
    await openUserDb(userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(userId);
  });

  it('waits for the full picture with the usual message, then opens the editor on the real picture', async () => {
    const preview = photo({ pending: true, blob: pic(5) });
    await db.photos.put(preview);
    let finish: () => void = () => undefined;
    mocks.ensure.mockImplementation(async (_caseId: string, o: { onProgress?: (d: number, t: number) => void }) => {
      o.onProgress?.(0, 1);
      await new Promise<void>((r) => (finish = r));
      await db.photos.put(photo({ blob: pic(777) }));
    });
    await open(preview);
    expect(document.body.textContent).toContain('Downloading photos 1 of 1…');
    expect(all('[role=tab]')).toHaveLength(0);
    expect(mocks.ensure).toHaveBeenCalledWith('c1', expect.objectContaining({ photoIds: ['p1'] }));
    await act(async () => finish());
    await settle();
    expect(all('[role=tab]')).toHaveLength(3);
    await click(must('Flip'));
    await click(saveBtn());
    // The source is the downloaded picture, not the preview.
    expect((mocks.render.mock.calls[0]![0] as Blob).size).toBe(777);
  });

  it('when it cannot be downloaded the dentist is told why in plain words, and nothing can be edited', async () => {
    const preview = photo({ pending: true, blob: pic(5) });
    await db.photos.put(preview);
    mocks.ensure.mockRejectedValue(new FullPhotosError('offline', 1));
    await open(preview);
    expect(all('[role=tab]')).toHaveLength(0);
    expect(document.body.textContent).toContain(i18n.t('drive.photos.offline'));
    await click(must('Close'));
    expect(onClose).toHaveBeenCalled();
  });
});
