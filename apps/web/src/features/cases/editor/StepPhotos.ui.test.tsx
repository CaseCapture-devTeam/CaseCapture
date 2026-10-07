import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';

const events = vi.hoisted(() => ({
  trackStatusChanged: vi.fn(),
  trackJourneyMark: vi.fn(),
  trackJourneyOwner: vi.fn(),
  trackJourneyStageAdd: vi.fn(),
  trackJourneyCompleted: vi.fn(),
  trackJourneyStepPhoto: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));

const svc = vi.hoisted(() => ({ addPhotos: vi.fn(), deletePhoto: vi.fn(async () => undefined), restorePhoto: vi.fn(async () => undefined) }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), ...svc }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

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
  userId = `step-photos-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
  Object.values(events).forEach((f) => f.mockReset());
  Object.values(svc).forEach((f) => f.mockClear());
});
afterEach(async () => {
  dismissAllConfirms();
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

const sp = getSpecialty('ortho');
const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'intraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  return Object.assign(c, over);
}

async function show(c: CaseRecord = newCase(), photos: PhotoRecord[] = []) {
  const rows = photos.map((p) => ({ ...p, caseId: c.id }));
  if (rows.length) await db.photos.bulkAdd(rows);
  useEditor.setState({ c, photos: rows, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <JourneyStep />
        <ConfirmHost />
      </>,
    ),
  );
  return c;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const rowOf = (id: string) => stageEl(id).querySelector<HTMLElement>('[data-step-photos]')!;
const tap = (b: Element | undefined | null) => act(async () => void (b as HTMLElement).click());
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp, within: ParentNode | null = dialog()) => [...(within?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const openMenu = async (trigger: Element) => act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
const menuItem = (label: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => label.test(i.textContent ?? ''));
const thumbs = (id: string) => [...rowOf(id).querySelectorAll<HTMLElement>('[data-step-photo]')];
const linked = (key: string) => store().journey?.photos?.[key];

describe('the photos row of a stage', () => {
  it('has only the Add photo button while no photo is linked, and none for a stage without steps', async () => {
    await show(newCase({ steps: { '0': [{ text: 'Extractions', hl: false }] } }));
    expect(rowOf('p:0').querySelector('[data-step-group]')).toBeNull();
    expect(rowOf('p:0').textContent).toContain('Add photo');
    expect(stageEl('p:1').querySelector('[data-step-photos]')).toBeNull();
  });

  it('groups the pictures by step, says what each shows in words, and counts them', async () => {
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|bond upper': [{ id: 'a1', r: 'b' }, { id: 'a2', r: 'a' }], 'p:0|extractions': [{ id: 'a3', r: 'd' }] } };
    await show(c, [photo('a1'), photo('a2'), photo('a3')]);
    const groups = [...rowOf('p:0').querySelectorAll<HTMLElement>('[data-step-group]')];
    expect(groups.map((g) => g.getAttribute('data-step-group'))).toEqual(['extractions', 'bond upper']);
    expect(groups[1]!.textContent).toContain('Bond upper');
    expect(groups[1]!.textContent).toContain('2 photos');
    expect(groups[0]!.textContent).toContain('1 photo');
    expect(thumbs('p:0').map((t) => [t.getAttribute('data-step-photo'), t.getAttribute('data-role'), t.textContent])).toEqual([
      ['a3', 'during', 'During'],
      ['a1', 'before', 'Before'],
      ['a2', 'after', 'After'],
    ]);
    expect(thumbs('p:0')[1]!.getAttribute('aria-label')).toBe('Before photo, a1.jpg. Options');
    // every thumbnail is a 44 px (or bigger) touch target
    expect(thumbs('p:0')[0]!.className).toContain('size-[72px]');
  });

  it('does not show a photo that is gone or sits in "Don\'t use"', async () => {
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|bond upper': [{ id: 'a1', r: 'b' }, { id: 'gone', r: 'a' }, { id: 'a2', r: 'd' }] } };
    await show(c, [photo('a1'), photo('a2', { category: 'unused' })]);
    expect(thumbs('p:0').map((t) => t.getAttribute('data-step-photo'))).toEqual(['a1']);
  });

  it('shows a count beside a done step', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|bond upper': { s: 'done', at: 5 } }, photos: { 'p:0|bond upper': [{ id: 'a1', r: 'b' }, { id: 'a2', r: 'a' }] } };
    await show(c, [photo('a1'), photo('a2')]);
    expect(stageEl('p:0').querySelector('[data-done-steps]')!.textContent).toContain('2 photos');
  });
});

describe('the thumbnail menu', () => {
  const withOne = async () => {
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|bond upper': [{ id: 'a1', r: 'b' }] } };
    await show(c, [photo('a1')]);
  };

  it('changes what the photo shows', async () => {
    await withOne();
    await openMenu(thumbs('p:0')[0]!);
    await tap(menuItem(/after photo/));
    await settle(20);
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a1', r: 'a' }]);
    expect(thumbs('p:0')[0]!.getAttribute('data-role')).toBe('after');
    expect(thumbs('p:0')[0]!.textContent).toBe('After');
  });

  it('takes the photo off the step but keeps it in the case', async () => {
    await withOne();
    await openMenu(thumbs('p:0')[0]!);
    await tap(menuItem(/Remove from step/));
    await settle(20);
    expect(store().journey).toBeUndefined();
    expect(thumbs('p:0')).toHaveLength(0);
    expect(await db.photos.get('a1')).toBeDefined();
    expect(svc.deletePhoto).not.toHaveBeenCalled();
  });

  it('deletes the photo only after the question is answered Yes', async () => {
    await withOne();
    await openMenu(thumbs('p:0')[0]!);
    await tap(menuItem(/Delete photo/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('Delete this photo?');
    await tap(dialogButton(/^Delete photo$/));
    await settle(20);
    expect(svc.deletePhoto).toHaveBeenCalledWith('a1');
  });

  it('a No leaves everything as it was', async () => {
    await withOne();
    await openMenu(thumbs('p:0')[0]!);
    await tap(menuItem(/Delete photo/));
    await settle(20);
    await tap(dialogButton(/Cancel/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(thumbs('p:0')).toHaveLength(1);
  });
});

describe('adding a photo to a step', () => {
  const openSheet = async (stage = 'p:0') => {
    await tap([...rowOf(stage).querySelectorAll('button')].find((b) => /Add photo/.test(b.textContent ?? '')));
    await settle(20);
  };

  it('starts on the step to do now, with During chosen', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 1 } } };
    await show(c);
    await openSheet();
    const select = dialog()!.querySelector('select')!;
    expect(select.value).toBe('bond upper');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Extractions', 'Bond upper']);
    const radios = [...dialog()!.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['Before', 'false'], ['During', 'true'], ['After', 'false']]);
  });

  it('adds photos of the case to the chosen step with the chosen role', async () => {
    await show(newCase(), [photo('a1'), photo('a2'), photo('a3', { category: 'steps' })]);
    await openSheet();
    const select = dialog()!.querySelector('select')!;
    await act(async () => {
      select.value = 'bond upper';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await tap([...dialog()!.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Before'));
    await tap(dialogButton(/From this case/));
    await settle(30);
    const picker = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => /Photos for this step/.test(d.textContent ?? ''))!;
    expect(picker).toBeDefined();
    const tile = (name: string) => [...picker.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith(name))!;
    await tap(tile('a1.jpg'));
    await tap(tile('a3.jpg'));
    await tap(dialogButton(/^Done$/, picker));
    await settle(30);
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a1', r: 'b' }, { id: 'a3', r: 'b' }]);
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(thumbs('p:0').map((t) => t.getAttribute('data-role'))).toEqual(['before', 'before']);
  });

  it('a photo already on another step moves to this one', async () => {
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|extractions': [{ id: 'a1', r: 'a' }] } };
    await show(c, [photo('a1')]);
    await openSheet();
    await tap(dialogButton(/From this case/));
    await settle(30);
    const picker = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => /Photos for this step/.test(d.textContent ?? ''))!;
    await tap([...picker.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith('a1.jpg')));
    await tap(dialogButton(/^Done$/, picker));
    await settle(30);
    expect(store().journey!.photos).toEqual({ 'p:0|extractions': [{ id: 'a1', r: 'd' }] });
  });

  it('takes pictures from the camera or files into the step photos and links them', async () => {
    await show(newCase(), []);
    svc.addPhotos.mockImplementation(async (caseId: string) => {
      const rec = photo('f1', { caseId, category: 'steps' });
      await db.photos.add(rec);
      return [rec];
    });
    await openSheet();
    const input = dialog()!.querySelector<HTMLInputElement>('[data-step-photo-files]')!;
    expect(input.accept).toBe('image/*');
    expect(input.multiple).toBe(true);
    const file = new File(['x'], 'tooth.jpg', { type: 'image/jpeg' });
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(60);
    expect(svc.addPhotos).toHaveBeenCalledTimes(1);
    const args = svc.addPhotos.mock.calls[0]!;
    expect(args[3]).toEqual([file]);
    expect(args[5]).toEqual({ category: 'steps' });
    expect(linked('p:0|extractions')).toEqual([{ id: 'f1', r: 'd' }]);
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(thumbs('p:0')).toHaveLength(1);
  });

  it('says so when the files cannot be read, and when adding fails, and links nothing', async () => {
    await show(newCase(), []);
    await openSheet();
    const input = () => dialog()!.querySelector<HTMLInputElement>('[data-step-photo-files]')!;
    const send = async () =>
      act(async () => {
        Object.defineProperty(input(), 'files', { value: [new File(['x'], 'a.txt', { type: 'text/plain' })], configurable: true });
        input().dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 40));
      });
    svc.addPhotos.mockResolvedValueOnce([]);
    await send();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('No photo could be read from those files.');
    svc.addPhotos.mockRejectedValueOnce(new Error('boom'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await send();
    quiet.mockRestore();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('The photos could not be added. Try again.');
    expect(store().journey).toBeUndefined();
  });

  it('offers the camera button only on a phone or tablet', async () => {
    await show(newCase(), []);
    await openSheet();
    expect(dialog()!.querySelector('[data-step-photo-camera]')).not.toBeNull(); // the hidden input is always there
    expect(dialogButton(/Take a photo/)).toBeUndefined();
  });
});

describe('right to left', () => {
  it('writes the words in Arabic and keeps the row working', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const c = newCase();
    c.journey = { v: 1, photos: { 'p:0|bond upper': [{ id: 'a1', r: 'b' }, { id: 'a2', r: 'a' }] } };
    await show(c, [photo('a1'), photo('a2')]);
    expect(thumbs('p:0').map((t) => t.textContent)).toEqual(['قبل', 'بعد']);
    expect(rowOf('p:0').textContent).toContain('إضافة صورة');
    await openMenu(thumbs('p:0')[0]!);
    await tap(menuItem(/أثناء/));
    await settle(20);
    expect(linked('p:0|bond upper')![0]).toEqual({ id: 'a1', r: 'd' });
    expect(thumbs('p:0')[0]!.textContent).toBe('أثناء');
  });
});
