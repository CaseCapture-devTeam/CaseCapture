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
import { chartOf, current, openCase, writeTool } from '../cycle/cycle.testkit';
import { addPointPhoto } from '../pointPhotos';
import { ColumnsStep } from './ColumnsStep';
import { DiagnoseStep } from './DiagnoseStep';
import { FindingsStep } from './FindingsStep';

const events = vi.hoisted(() => ({ trackPointPhotoAdd: vi.fn(), trackPointPhotoPick: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
const svc = vi.hoisted(() => ({ addPhotos: vi.fn(), deletePhoto: vi.fn(async () => undefined), restorePhoto: vi.fn(async () => undefined) }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `diagnose-photos-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
  Object.values(events).forEach((f) => f.mockReset());
  Object.values(svc).forEach((f) => f.mockClear());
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

const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'intraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

/** A prostho case with a deep cavity on 47 and a missing 36 (both written into the key findings and the problem list), and these photos in the case. */
async function show(photos: PhotoRecord[] = [], ui: 'diagnose' | 'plain' = 'diagnose', link?: (c: ReturnType<typeof current>) => void) {
  openCase('prostho');
  writeTool('teeth', chartOf({ '47': ['caries.deep'], '36': ['missing'] }));
  const c = current();
  const rows = photos.map((p) => ({ ...p, caseId: c.id }));
  if (rows.length) await db.photos.bulkAdd(rows);
  useEditor.setState({ photos: rows });
  if (link) useEditor.getState().update((d) => link(d));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        {ui === 'diagnose' ? (
          <DiagnoseStep clinical={null} />
        ) : (
          <>
            <FindingsStep embedded />
            <ColumnsStep kind="problem" embedded keyStar />
          </>
        )}
        <ConfirmHost />
        <LightboxHost />
      </MemoryRouter>,
    ),
  );
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const tap = (b: Element | undefined | null) => act(async () => void (b as HTMLElement).click());
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp, within: ParentNode | null = dialog()) => [...(within?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const cameras = (key: string) => [...host!.querySelectorAll<HTMLElement>(`[data-point-camera="${key}"]`)];
const CARIES = 'i:teeth|caries.deep';
const MISSING = 'i:teeth|missing';
const sendFiles = async (files: File[]) => {
  const input = dialog()!.querySelector<HTMLInputElement>('[data-point-files]')!;
  await act(async () => {
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
  });
};

describe('the camera of a diagnosis point', () => {
  it('every problem of the list has one, with the number of its photos', async () => {
    await show([photo('a1'), photo('a2')], 'diagnose', (d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(undefined, CARIES, 'a1', '47'), CARIES, 'a2');
    });
    // ONE list: a problem has one camera
    expect(cameras(CARIES)).toHaveLength(1);
    expect(cameras(MISSING)).toHaveLength(1);
    expect(cameras(CARIES).map((b) => b.getAttribute('data-count'))).toEqual(['2']);
    expect(cameras(MISSING).map((b) => b.getAttribute('data-count'))).toEqual(['0']);
    expect(cameras(CARIES)[0]!.getAttribute('aria-label')).toBe('Add a photo to Caries · deep: 47. It has 2 photos.');
    expect(cameras(MISSING)[0]!.getAttribute('aria-label')).toBe('Add a photo to Missing: 36');
    expect(host!.querySelectorAll(`[data-point-thumbs="${CARIES}"]`)).toHaveLength(1);
    expect(host!.querySelectorAll(`[data-point-thumbs="${MISSING}"]`)).toHaveLength(0); // no photo, no extra line
    // 44 px targets
    expect(cameras(CARIES)[0]!.className).toContain('size-11');
  });

  it('shows the first three thumbnails and "+n" for the rest, and counts only photos that still exist and may be shown', async () => {
    await show([photo('a1'), photo('a2'), photo('a3'), photo('a4'), photo('a5', { category: 'unused' })], 'diagnose', (d) => {
      for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'gone']) d.pointPhotos = addPointPhoto(d.pointPhotos, CARIES, id);
    });
    const thumbs = host!.querySelector(`[data-point-thumbs="${CARIES}"]`)!;
    expect([...thumbs.querySelectorAll('[data-point-thumb]')].map((b) => b.getAttribute('data-point-thumb'))).toEqual(['a1', 'a2', 'a3']);
    expect(thumbs.querySelector('[data-point-more]')!.textContent).toBe('+1');
    expect(cameras(CARIES)[0]!.getAttribute('data-count')).toBe('4');
    // the links of the photo in "Don't use" and of the photo that is gone stay stored
    expect(current().pointPhotos!.points[CARIES]).toHaveLength(6);
  });

  it('is not shown while the connected flow is off (the plain findings and problem steps)', async () => {
    await show([photo('a1')], 'plain');
    expect(host!.querySelector('[data-point-camera]')).toBeNull();
    expect(host!.querySelector('[data-point-thumbs]')).toBeNull();
  });

  it('keeps the star and typing working', async () => {
    await show([], 'diagnose');
    const star = host!.querySelector<HTMLElement>('[data-key-star]')!;
    const was = star.getAttribute('aria-pressed');
    await tap(star);
    expect(host!.querySelector<HTMLElement>('[data-key-star]')!.getAttribute('aria-pressed')).not.toBe(was);
    // typing a problem of his own adds a row with its own camera
    const input = host!.querySelector<HTMLInputElement>('[data-problem-add]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'Bruxism');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await tap(host!.querySelector('button[type="submit"]'));
    expect(Object.values(current().problem).flat().map((x) => x.text)).toContain('Bruxism');
    expect(cameras('c:bruxism').length).toBe(1);
  });

  it('a typed problem that is renamed keeps its photos', async () => {
    await show([photo('a1')], 'diagnose', (d) => {
      d.problem['1'] = [{ text: 'Bruxism', hl: false }];
      d.pointPhotos = addPointPhoto(d.pointPhotos, 'c:bruxism', 'a1');
    });
    const row = host!.querySelector('[data-problem-point="c:bruxism"]')!;
    await act(async () => void row.querySelector('[data-problem-menu]')!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
    await tap([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Rename'));
    await settle(20);
    const input = host!.querySelector<HTMLInputElement>('input[aria-label="Name of Bruxism"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'Night bruxism');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(current().pointPhotos!.points).toEqual({ 'c:night bruxism': [{ id: 'a1' }] });
    expect(cameras('c:night bruxism')[0]!.getAttribute('data-count')).toBe('1');
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show([photo('a1')], 'diagnose', (d) => {
      d.pointPhotos = addPointPhoto(undefined, CARIES, 'a1');
    });
    expect(cameras(CARIES)).toHaveLength(1);
    expect(cameras(CARIES)[0]!.getAttribute('aria-label')).toContain('إضافة صورة إلى');
    await tap(cameras(CARIES)[0]);
    await settle(30);
    expect(dialog()!.textContent).toContain('الكاميرا أو الملفات');
  });
});

describe('the sheet "Add a photo to…"', () => {
  it('names the point, offers the two ways and the case photos', async () => {
    await show([photo('a1'), photo('a2')]);
    await tap(cameras(CARIES)[0]);
    await settle(30);
    expect(dialog()!.textContent).toContain('Add a photo to');
    expect(dialog()!.textContent).toContain('Caries · deep: 47');
    expect(dialogButton(/Camera or files/)).toBeDefined();
    expect(dialogButton(/From this case's photos/)).toBeDefined();
    const input = dialog()!.querySelector<HTMLInputElement>('[data-point-files]')!;
    expect(input.accept).toBe('image/*');
    expect(input.multiple).toBe(true);
    expect([...dialog()!.querySelectorAll('[data-strip-photo]')].map((b) => b.getAttribute('data-strip-photo'))).toEqual(['a1', 'a2']);
  });

  it('camera or files: the photos go into the case\'s "Diagnosis photos" and onto the point, with the tooth', async () => {
    await show([]);
    svc.addPhotos.mockImplementation(async (caseId: string) => {
      const rec = photo('f1', { caseId, category: 'diagnosis' });
      await db.photos.add(rec);
      useEditor.setState({ photos: [rec] });
      return [rec];
    });
    await tap(cameras(CARIES)[0]);
    await settle(30);
    const file = new File(['x'], 'tooth.jpg', { type: 'image/jpeg' });
    await sendFiles([file]);
    await settle(60);
    expect(svc.addPhotos).toHaveBeenCalledTimes(1);
    const args = svc.addPhotos.mock.calls[0]!;
    expect(args[3]).toEqual([file]);
    expect(args[5]).toEqual({ category: 'diagnosis' });
    expect(current().pointPhotos!.points[CARIES]).toEqual([{ id: 'f1', t: '47' }]);
    expect(events.trackPointPhotoAdd).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(cameras(CARIES)[0]!.getAttribute('data-count')).toBe('1');
  });

  it('says so when the files cannot be read, and when adding fails, and links nothing', async () => {
    await show([]);
    await tap(cameras(CARIES)[0]);
    await settle(30);
    svc.addPhotos.mockResolvedValueOnce([]);
    await sendFiles([new File(['x'], 'a.txt', { type: 'text/plain' })]);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('No photo could be read from those files.');
    svc.addPhotos.mockRejectedValueOnce(new Error('boom'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sendFiles([new File(['x'], 'a.jpg', { type: 'image/jpeg' })]);
    quiet.mockRestore();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('The photos could not be added. Try again.');
    expect(current().pointPhotos).toBeUndefined();
  });

  it('a tap on a photo of the strip attaches it, another tap takes it off; the case keeps the photo', async () => {
    await show([photo('a1'), photo('a2')]);
    await tap(cameras(CARIES)[0]);
    await settle(30);
    const tile = (id: string) => dialog()!.querySelector<HTMLElement>(`[data-strip-photo="${id}"]`)!;
    await tap(tile('a2'));
    expect(current().pointPhotos!.points[CARIES]).toEqual([{ id: 'a2', t: '47' }]); // the point has exactly one tooth: the photo is about it
    expect(tile('a2').getAttribute('aria-pressed')).toBe('true');
    // nothing moved: the strip keeps the order it had when the sheet opened
    expect([...dialog()!.querySelectorAll('[data-strip-photo]')].map((b) => b.getAttribute('data-strip-photo'))).toEqual(['a1', 'a2']);
    await tap(tile('a2'));
    expect(current().pointPhotos).toBeUndefined();
    expect(await db.photos.get('a2')).toBeDefined();
    expect(events.trackPointPhotoPick).toHaveBeenCalledTimes(1);
  });

  it('"From this case\'s photos" picks several at once, already attached ones shown ticked and removable', async () => {
    await show([photo('a1'), photo('a2'), photo('a3')], 'diagnose', (d) => {
      d.pointPhotos = addPointPhoto(undefined, CARIES, 'a1', '47');
    });
    await tap(cameras(CARIES)[0]);
    await settle(30);
    await tap(dialogButton(/From this case's photos/));
    await settle(30);
    const picker = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => /Photos for this finding/.test(d.textContent ?? ''))!;
    const tile = (name: string) => [...picker.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith(name))!;
    expect(tile('a1.jpg').getAttribute('aria-pressed')).toBe('true');
    await tap(tile('a1.jpg')); // off
    await tap(tile('a2.jpg'));
    await tap(tile('a3.jpg'));
    await tap(dialogButton(/^Done$/, picker));
    await settle(30);
    expect(current().pointPhotos!.points[CARIES]).toEqual([{ id: 'a2', t: '47' }, { id: 'a3', t: '47' }]);
    expect(events.trackPointPhotoPick).toHaveBeenCalledTimes(1);
  });

  it('says plainly that this device cannot open pictures, and attaches nothing', async () => {
    await show([photo('a1')]);
    usePhotoHealth.setState({ state: 'stuck' });
    await tap(cameras(CARIES)[0]);
    await settle(30);
    expect(dialog()!.querySelector('[data-point-stuck]')?.textContent).toContain('cannot open pictures right now');
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-point-camera-files]')!.disabled).toBe(true);
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-point-from-case]')!.disabled).toBe(true);
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-strip-photo="a1"]')!.disabled).toBe(true);
    expect(svc.addPhotos).not.toHaveBeenCalled();
  });

  it('says so when the point holds the most photos it can, and does not add more', async () => {
    const many = Array.from({ length: 40 }, (_, i) => photo(`p${i + 1}`));
    await show([...many, photo('x1')], 'diagnose', (d) => {
      for (const p of many) d.pointPhotos = addPointPhoto(d.pointPhotos, CARIES, p.id);
    });
    await tap(cameras(CARIES)[0]);
    await settle(30);
    expect(dialog()!.querySelector('[data-point-full]')?.textContent).toContain('most photos it can (40)');
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-point-camera-files]')!.disabled).toBe(true);
    await tap(dialog()!.querySelector('[data-strip-photo="x1"]'));
    expect(current().pointPhotos!.points[CARIES]).toHaveLength(40);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('40');
  });
});

describe('the thumbnails open the viewer', () => {
  const withOne = () =>
    show([photo('a1'), photo('a2')], 'diagnose', (d) => {
      d.pointPhotos = addPointPhoto(addPointPhoto(addPointPhoto(undefined, CARIES, 'a1'), CARIES, 'a2'), MISSING, 'a1');
    });
  const open = async (id: string) => {
    await tap(host!.querySelector(`[data-point-thumbs="${CARIES}"] [data-point-thumb="${id}"]`));
    await settle(30);
  };
  const lbAction = (label: RegExp) => [...document.querySelectorAll<HTMLElement>('[data-lightbox-action]')].find((b) => label.test(b.title));

  it('shows that point\'s photos with a way to take one OFF the point and a way to delete it', async () => {
    await withOne();
    await open('a2');
    expect(useLightbox.getState().items).toHaveLength(2);
    expect(useLightbox.getState().index).toBe(1);
    expect(lbAction(/Take off this finding/)).toBeDefined();
    expect(lbAction(/Delete photo/)).toBeDefined();
  });

  it('takes a photo off the point but keeps it in the case and on its other points', async () => {
    await withOne();
    await open('a1');
    await tap(lbAction(/Take off this finding/));
    await settle(20);
    expect(current().pointPhotos!.points).toEqual({ [CARIES]: [{ id: 'a2' }], [MISSING]: [{ id: 'a1' }] });
    expect(await db.photos.get('a1')).toBeDefined();
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(useLightbox.getState().index).toBe(-1);
  });

  it('deletes the photo only after the question is answered Yes, and it leaves every point', async () => {
    await withOne();
    await open('a1');
    await tap(lbAction(/Delete photo/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('Delete this photo?');
    expect(dialog()?.textContent).toContain('not only from this finding');
    await tap(dialogButton(/^Delete photo$/));
    await settle(30);
    expect(svc.deletePhoto).toHaveBeenCalledWith('a1');
    expect(current().pointPhotos!.points).toEqual({ [CARIES]: [{ id: 'a2' }] });
  });

  it('a No leaves everything as it was', async () => {
    await withOne();
    await open('a1');
    await tap(lbAction(/Delete photo/));
    await settle(20);
    await tap(dialogButton(/Cancel/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(current().pointPhotos!.points[CARIES]).toHaveLength(2);
  });
});
