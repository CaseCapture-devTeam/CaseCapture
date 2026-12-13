import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, ToastHost, dismissAllConfirms } from '@/ui/overlays';
import { useLightbox } from '@/ui/Lightbox';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { usePagePrompt } from '@/features/patientPage/store';
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { installStageLayout } from '@/test/stageLayout';
import { blankCase } from '../repo';
import { JourneyStep, type JourneyMode } from './JourneyStep';

/**
 * Track: every step has its own camera button (with the count of its photos), one tap opens the add sheet already on that step, and the step's pictures sit under its row, inside
 * its card. What no step has claimed is "Not on a step yet" at the end of the page. The whole journey (no mode) and Plan are as they were.
 */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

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
const origRect = HTMLLIElement.prototype.getBoundingClientRect;
let unstage: (() => void) | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  unstage = installStageLayout(); // the stage card is as big as the page: a drop anywhere is in the step's own stage
  userId = `journey-step-photos-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
  usePagePrompt.getState().disarm();
  installFrames();
  Object.values(events).forEach((f) => f.mockReset());
  Object.values(svc).forEach((f) => f.mockClear());
});
afterEach(async () => {
  HTMLLIElement.prototype.getBoundingClientRect = origRect;
  unstage?.();
  unstage = null;
  removeFrames();
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  useLightbox.setState({ items: [], index: -1 });
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
});

const sp = getSpecialty('ortho');
const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'steps', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

/**
 * Extractions (done, with a Before and an After), Bond upper (planned, the next one, with a During), Scaling (done, with a Before only), Polish (planned, no photo); a second stage with
 * one step. Photos a6 (steps category, nobody's) and i7 (intraoral) are not on any step.
 */
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }, { text: 'Scaling', hl: false }, { text: 'Polish', hl: false }], '1': [{ text: 'Gap closing visit', hl: false }] };
  c.journey = {
    v: 1,
    marks: { 'p:0|extractions': { s: 'done', at: 1_700_000_000_000 }, 'p:0|scaling': { s: 'done', at: 1_700_100_000_000 } },
    photos: { 'p:0|extractions': [{ id: 'a1', r: 'b' }, { id: 'a2', r: 'a' }], 'p:0|bond upper': [{ id: 'a3', r: 'd' }], 'p:0|scaling': [{ id: 'a5', r: 'b' }] },
    teeth: { 'p:0|extractions': ['14'], 'p:0|bond upper': ['11'] },
  };
  return Object.assign(c, over);
}
const PHOTOS = () => [photo('a1'), photo('a2'), photo('a3'), photo('a5'), photo('a6'), photo('i7', { category: 'intraoral' })];

async function show(mode: JourneyMode | undefined, c: CaseRecord = newCase(), photos: PhotoRecord[] = PHOTOS()) {
  const rows = photos.map((p) => ({ ...p, caseId: c.id }));
  if (rows.length) await db.photos.bulkAdd(rows);
  useEditor.setState({ c, photos: rows, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <JourneyStep mode={mode} />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  return c;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id = 'p:0') => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const rowsOf = (id = 'p:0') => [...stageEl(id).querySelectorAll<HTMLLIElement>('ul > li')].filter((li) => li.querySelector('[data-chip-main]'));
const rowNamed = (name: string) => rowsOf().find((li) => li.querySelector('[data-chip-main]')!.textContent!.includes(name))!;
const cameraOf = (name: string) => rowNamed(name).querySelector<HTMLButtonElement>('[data-step-camera]')!;
const stripOf = (name: string) => rowNamed(name).querySelector<HTMLElement>('[data-step-strip]');
const thumbsOf = (name: string) => [...(stripOf(name)?.querySelectorAll<HTMLElement>('[data-step-photo]') ?? [])];
const stepsOf = () => store().steps['0']!.map((x) => x.text);
const tap = (b: Element | null | undefined) => act(async () => void (b as HTMLElement).click());
const pointerDown = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp, within: ParentNode | null = dialog()) => [...(within?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const menuItem = (label: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => label.test(i.textContent ?? ''));
const linked = (key: string) => store().journey?.photos?.[key];
const marks = () => store().journey?.marks ?? {};
const radios = () => [...dialog()!.querySelectorAll('[role="radio"]')].map((r) => [r.textContent, r.getAttribute('aria-checked')]);
const picker = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => /Photos for this step/.test(d.textContent ?? ''))!;
const tile = (name: string) => [...picker().querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith(name))!;
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
const sendFiles = async (files: File[]) => {
  const input = dialog()!.querySelector<HTMLInputElement>('[data-step-photo-files]')!;
  await act(async () => {
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(60);
};

describe('the camera button of a step', () => {
  it('is on every row of Track, before the "…", with the count of the step\'s photos; filled when it has some', async () => {
    await show('track');
    expect(stageEl().querySelectorAll('[data-step-camera]')).toHaveLength(4);
    expect(rowsOf().map((li) => li.querySelector('[data-step-camera]')!.getAttribute('data-count'))).toEqual(['2', '1', '1', '0']);
    expect(cameraOf('Extractions').textContent).toBe('2');
    expect(cameraOf('Polish').textContent).toBe('');
    expect(cameraOf('Extractions').className).toContain('bg-accent-soft');
    expect(cameraOf('Polish').className).not.toContain('bg-accent-soft');
    expect(cameraOf('Bond upper').getAttribute('aria-label')).toBe('Add a photo to Bond upper · 1 photo');
    expect(cameraOf('Polish').getAttribute('aria-label')).toBe('Add a photo to Polish');
    // a 36 px button with a 44 px hit area, a "chip action" (never a drag, never a tick), right before the "…" of its row
    expect(cameraOf('Polish').className).toContain('size-9');
    expect(cameraOf('Polish').className).toContain('after:-inset-1');
    expect(cameraOf('Polish').hasAttribute('data-chip-action')).toBe(true);
    const menu = rowNamed('Polish').querySelector('[data-chip-menu]')!;
    expect(cameraOf('Polish').nextElementSibling!.contains(menu) || cameraOf('Polish').nextElementSibling === menu).toBe(true);
  });

  it('is not in Plan, nor in the whole journey (no mode)', async () => {
    await show('plan');
    expect(host!.querySelector('[data-step-camera]')).toBeNull();
    expect(host!.querySelector('[data-step-strip]')).toBeNull();
    expect(host!.querySelector('[data-unlinked-photos]')).toBeNull();
    expect(stageEl().querySelector('[data-step-photos]')).toBeNull();
    expect(stageEl().querySelector('[data-step-teeth-open]')).not.toBeNull();
  });

  it('the whole journey keeps its block of photos with the one Add photo button and the step chooser', async () => {
    await show(undefined);
    expect(host!.querySelector('[data-step-camera]')).toBeNull();
    expect(host!.querySelector('[data-step-strip]')).toBeNull();
    expect(host!.querySelector('[data-unlinked-photos]')).toBeNull();
    const block = stageEl().querySelector('[data-step-photos]')!;
    expect(block.textContent).toContain('Add photo');
    await tap([...block.querySelectorAll('button')].find((b) => /Add photo/.test(b.textContent ?? '')));
    await settle(20);
    expect(dialog()!.querySelector('select')).not.toBeNull();
    expect(dialog()!.textContent).toContain('Add photos to a step');
  });

  it('a tap opens the sheet already on that step: its name in the title, no step to choose, nothing ticked and nothing dragged', async () => {
    await show('track');
    const before = JSON.stringify(marks());
    await tap(cameraOf('Polish'));
    await settle(20);
    expect(dialog()!.textContent!.replace(/[\u2066-\u2069]/g, '')).toContain('Add a photo to: Polish');
    expect(dialog()!.querySelector('select')).toBeNull();
    expect(dialog()!.querySelector('[data-step-photo-sheet="polish"]')).not.toBeNull();
    expect(radios()).toEqual([['Before', 'false'], ['During', 'true'], ['After', 'false']]);
    // the two ways, "Camera or files" first and filled
    const buttons = [...dialog()!.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons.indexOf('Camera or files')).toBeGreaterThanOrEqual(0);
    expect(buttons.indexOf('Camera or files')).toBeLessThan(buttons.indexOf('From this case’s photos'));
    expect(JSON.stringify(marks())).toBe(before);
  });

  it('presses on it never start a drag and never tick the step', async () => {
    await show('track');
    HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
      const y = [...this.parentElement!.children].indexOf(this) * 50;
      return { left: 0, right: 300, top: y, bottom: y + 40, width: 300, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect;
    };
    const before = JSON.stringify(marks());
    ptr(cameraOf('Polish'), 'pointerdown', 20, 160);
    ptr(window, 'pointermove', 20, 10);
    expect(document.body.querySelector('body > .fixed')).toBeNull();
    ptr(window, 'pointerup', 20, 10);
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling', 'Polish']);
    expect(JSON.stringify(marks())).toBe(before);
    // a finger on it (touch) held long enough to lift a row does not lift one either
    vi.useFakeTimers();
    ptr(cameraOf('Polish'), 'pointerdown', 20, 160, 'touch');
    act(() => void vi.advanceTimersByTime(600));
    expect(document.body.querySelector('body > .fixed')).toBeNull();
    ptr(window, 'pointerup', 20, 160, 'touch');
    vi.useRealTimers();
  });
});

describe('the role a photo starts with', () => {
  const roleFor = async (name: string) => {
    await tap(cameraOf(name));
    await settle(20);
    return radios().find((r) => r[1] === 'true')![0];
  };
  it('is During, and also After when the step is done and has a Before but no After yet (and says so by showing it chosen)', async () => {
    await show('track');
    expect(await roleFor('Polish')).toBe('During'); // planned, no photo
    await tap(dialogButton(/^Close$/) ?? dialog()!.querySelector('button[aria-label="Close"]'));
    await settle(300);
    expect(await roleFor('Bond upper')).toBe('During'); // planned, has a During
    await tap(dialog()!.querySelector('button[aria-label="Close"]'));
    await settle(300);
    expect(await roleFor('Extractions')).toBe('During'); // done, but it has its After already
    await tap(dialog()!.querySelector('button[aria-label="Close"]'));
    await settle(300);
    expect(await roleFor('Scaling')).toBe('After'); // done, has a Before only
  });
});

describe('adding to a step from the camera or files', () => {
  it('takes the pictures, links them to THAT step with the chosen role, and they appear under its row; the camera button is the same element and shows the new count', async () => {
    await show('track');
    const camera = cameraOf('Polish');
    svc.addPhotos.mockImplementation(async (caseId: string) => {
      const rec = photo('f1', { caseId });
      await db.photos.add(rec);
      return [rec];
    });
    await tap(camera);
    await settle(20);
    await tap([...dialog()!.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Before'));
    expect(stripOf('Polish')).toBeNull();
    await sendFiles([new File(['x'], 'tooth.jpg', { type: 'image/jpeg' })]);
    expect(svc.addPhotos.mock.calls[0]![3]).toHaveLength(1);
    expect(svc.addPhotos.mock.calls[0]![5]).toEqual({ category: 'steps' });
    expect(linked('p:0|polish')).toEqual([{ id: 'f1', r: 'b' }]);
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(cameraOf('Polish')).toBe(camera);
    expect(camera.getAttribute('data-count')).toBe('1');
    expect(camera.textContent).toBe('1');
    expect(thumbsOf('Polish').map((t) => [t.getAttribute('data-step-photo'), t.getAttribute('data-role'), t.textContent])).toEqual([['f1', 'before', 'Before']]);
    // other steps are untouched
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a3', r: 'd' }]);
  });

  it('says so when the files cannot be read, and links nothing', async () => {
    await show('track');
    await tap(cameraOf('Polish'));
    await settle(20);
    svc.addPhotos.mockResolvedValueOnce([]);
    await sendFiles([new File(['x'], 'a.txt', { type: 'text/plain' })]);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('No photo could be read from those files.');
    expect(linked('p:0|polish')).toBeUndefined();
  });
});

describe('adding to a step from the photos already in the case', () => {
  it('shows the photos the step has already as ticked; a new tick is added with the chosen role, and a photo of another step moves here', async () => {
    await show('track');
    await tap(cameraOf('Bond upper'));
    await settle(20);
    await tap([...dialog()!.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'After'));
    await tap(dialogButton(/From this case’s photos/));
    await settle(30);
    expect(tile('a3.jpg').getAttribute('aria-pressed')).toBe('true'); // already on this step
    expect(tile('a1.jpg').getAttribute('aria-pressed')).toBe('false');
    // the photos of the "Don't use" category are not offered, as before; the others are, wherever they sit now
    expect([...picker().querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') ?? '').startsWith('i7.jpg'))).toBe(true);
    await tap(tile('a6.jpg'));
    await tap(tile('a1.jpg'));
    await tap(dialogButton(/^Done$/, picker()));
    await settle(30);
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a3', r: 'd' }, { id: 'a1', r: 'a' }, { id: 'a6', r: 'a' }]);
    expect(linked('p:0|extractions')).toEqual([{ id: 'a2', r: 'a' }]); // a1 left the step it was on
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(thumbsOf('Bond upper').map((t) => t.getAttribute('data-step-photo'))).toEqual(['a3', 'a1', 'a6']);
    expect(cameraOf('Bond upper').textContent).toBe('3');
    // one Undo takes it all back
    await act(async () => useEditor.getState().undo());
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a3', r: 'd' }]);
    expect(linked('p:0|extractions')).toEqual([{ id: 'a1', r: 'b' }, { id: 'a2', r: 'a' }]);
  });

  it('a ticked photo that loses its tick comes off the step (it stays in the case) and a Done without a change does nothing', async () => {
    await show('track');
    await tap(cameraOf('Extractions'));
    await settle(20);
    await tap(dialogButton(/From this case’s photos/));
    await settle(30);
    expect(['a1.jpg', 'a2.jpg'].map((x) => tile(x).getAttribute('aria-pressed'))).toEqual(['true', 'true']);
    await tap(dialogButton(/^Done$/, picker()));
    await settle(30);
    expect(useEditor.getState().past).toHaveLength(0);
    expect(events.trackJourneyStepPhoto).not.toHaveBeenCalled();
    await tap(cameraOf('Extractions'));
    await settle(20);
    await tap(dialogButton(/From this case’s photos/));
    await settle(30);
    await tap(tile('a1.jpg'));
    await tap(dialogButton(/^Done$/, picker()));
    await settle(30);
    expect(linked('p:0|extractions')).toEqual([{ id: 'a2', r: 'a' }]);
    expect(await db.photos.get('a1')).toBeDefined();
    expect(events.trackJourneyStepPhoto).not.toHaveBeenCalled(); // nothing was put on a step
  });
});

describe('the pictures under a step', () => {
  it('sit inside the row of their step, in a strip with the word of what each shows; a step without pictures has no strip', async () => {
    await show('track');
    expect(rowsOf().map((li) => li.querySelector('[data-step-strip]')?.getAttribute('data-step-strip') ?? null)).toEqual(['extractions', 'bond upper', 'scaling', null]);
    expect(thumbsOf('Extractions').map((t) => [t.getAttribute('data-step-photo'), t.textContent])).toEqual([['a1', 'Before'], ['a2', 'After']]);
    expect(thumbsOf('Bond upper').map((t) => [t.getAttribute('data-step-photo'), t.textContent])).toEqual([['a3', 'During']]);
    // inside the card of the row (the same box as the tick and the name), after them
    const card = rowNamed('Extractions').querySelector<HTMLElement>(':scope > span')!;
    expect(card.contains(stripOf('Extractions'))).toBe(true);
    expect(card.querySelector('[data-chip-status]')).not.toBeNull();
    expect(stripOf('Extractions')!.hasAttribute('data-chip-action')).toBe(true);
    expect(thumbsOf('Extractions')[0]!.getAttribute('aria-label')).toBe('Before photo, a1.jpg. Options');
    // 44 px or more
    expect(thumbsOf('Extractions')[0]!.className).toContain('size-12');
  });

  it('does not show a photo that is gone or sits in "Don\'t use"', async () => {
    const c = newCase();
    c.journey!.photos!['p:0|polish'] = [{ id: 'gone', r: 'd' }, { id: 'u1', r: 'd' }];
    await show('track', c, [...PHOTOS(), photo('u1', { category: 'unused' })]);
    expect(stripOf('Polish')).toBeNull();
    expect(cameraOf('Polish').getAttribute('data-count')).toBe('0');
  });

  it('the thumbnail menu changes what the photo shows, takes it off the step, opens it and deletes it only after a Yes', async () => {
    await show('track');
    await pointerDown(thumbsOf('Extractions')[0]!);
    await tap(menuItem(/after photo/));
    await settle(20);
    expect(linked('p:0|extractions')).toEqual([{ id: 'a1', r: 'a' }, { id: 'a2', r: 'a' }]);
    expect(thumbsOf('Extractions')[0]!.textContent).toBe('After');

    await pointerDown(thumbsOf('Bond upper')[0]!);
    await tap(menuItem(/View photo/));
    await settle(20);
    expect(useLightbox.getState().items.map((i) => i.caption)).toEqual(['a3.jpg']);
    expect(useLightbox.getState().index).toBe(0);

    await pointerDown(thumbsOf('Scaling')[0]!);
    await tap(menuItem(/Delete photo/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('Delete this photo?');
    await tap(dialogButton(/^Delete photo$/));
    await settle(20);
    expect(svc.deletePhoto).toHaveBeenCalledWith('a5');

    await pointerDown(thumbsOf('Extractions')[1]!);
    await tap(menuItem(/Remove from step/));
    await settle(20);
    expect(linked('p:0|extractions')).toEqual([{ id: 'a1', r: 'a' }]);
    expect(await db.photos.get('a2')).toBeDefined();
    expect(cameraOf('Extractions').textContent).toBe('1');
  });

  it('a tap on a picture opens its menu only: it does not tick the step, drag the row or open the sheet', async () => {
    await show('track');
    const before = JSON.stringify(marks());
    await pointerDown(thumbsOf('Extractions')[0]!);
    expect(menuItem(/Remove from step/)).toBeDefined();
    expect(dialog()).toBeNull();
    expect(JSON.stringify(marks())).toBe(before);
  });
});

describe('rows with pictures are taller: the steps still change places', () => {
  /** A row is as tall as its strip makes it: 44 px for the line and 76 px for a strip. Rows are 6 px apart. */
  const tallRects = () => {
    HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
      const sibs = [...this.parentElement!.children] as HTMLElement[];
      const h = (li: HTMLElement) => (li.querySelector('[data-step-strip]') ? 120 : 44);
      let y = 0;
      for (const s of sibs) {
        if (s === this) break;
        y += h(s) + 6;
      }
      return { left: 0, right: 300, top: y, bottom: y + h(this), width: 300, height: h(this), x: 0, y, toJSON: () => ({}) } as DOMRect;
    };
  };
  // Extractions 0-120, Bond upper 126-246, Scaling 252-372, Polish 378-422

  it('a mouse drags the last (short) step above a tall one and the first (tall) one to the end', async () => {
    await show('track');
    tallRects();
    ptr(rowNamed('Polish').querySelector('[data-chip-main]')!, 'pointerdown', 20, 390);
    ptr(window, 'pointermove', 20, 380);
    ptr(window, 'pointermove', 20, 5);
    ptr(window, 'pointerup', 20, 5);
    expect(stepsOf()).toEqual(['Polish', 'Extractions', 'Bond upper', 'Scaling']);
    // the pictures went with their steps
    expect(thumbsOf('Extractions')).toHaveLength(2);
    expect(linked('p:0|polish')).toBeUndefined();

    ptr(rowNamed('Extractions').querySelector('[data-chip-main]')!, 'pointerdown', 20, 60);
    ptr(window, 'pointermove', 20, 70);
    ptr(window, 'pointermove', 20, 420);
    ptr(window, 'pointerup', 20, 420);
    expect(stepsOf()).toEqual(['Polish', 'Bond upper', 'Scaling', 'Extractions']);
  });

  it('a press on a tall step that does not move is not a move, wherever on the row it is', async () => {
    await show('track');
    tallRects();
    ptr(rowNamed('Bond upper').querySelector('[data-chip-main]')!, 'pointerdown', 20, 140);
    ptr(window, 'pointermove', 20, 144);
    ptr(window, 'pointermove', 20, 170);
    ptr(window, 'pointermove', 20, 140);
    ptr(window, 'pointerup', 20, 140);
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling', 'Polish']);
  });

  it('Alt+Arrow moves a step that has pictures, and its pictures and camera count go with it', async () => {
    await show('track');
    const main = rowNamed('Extractions').querySelector<HTMLElement>('[data-chip-main]')!;
    await act(async () => void main.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true })));
    expect(stepsOf()).toEqual(['Bond upper', 'Extractions', 'Scaling', 'Polish']);
    expect(thumbsOf('Extractions').map((t) => t.getAttribute('data-step-photo'))).toEqual(['a1', 'a2']);
    expect(rowsOf()[1]!.contains(cameraOf('Extractions'))).toBe(true);
  });

  it('while a tall step is lifted its place stays as tall as it was, and the picture strip is not drawn twice', async () => {
    await show('track');
    tallRects();
    ptr(rowNamed('Extractions').querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 26);
    ptr(window, 'pointermove', 20, 200);
    const lifted = rowsOf().find((li) => li.className.includes('relative'))!;
    expect(lifted.querySelector('[data-step-strip]')).not.toBeNull();
    expect(lifted.querySelector<HTMLElement>(':scope > span')!.className).toContain('opacity-0');
    // the floating copy is the one-line name: no pictures on it
    expect(document.body.querySelector('body > .fixed [data-step-strip]')).toBeNull();
    expect(document.body.querySelector('body > .fixed [data-step-photo]')).toBeNull();
    ptr(window, 'pointerup', 20, 200);
  });
});

describe('Not on a step yet', () => {
  it('lists the treatment photos that no step has, at the end of the page, before "Add stage"; photos of other categories and ones that are on a step are not in it', async () => {
    await show('track');
    const sec = host!.querySelector<HTMLElement>('[data-unlinked-photos]')!;
    expect(sec.textContent).toContain('Not on a step yet');
    expect([...sec.querySelectorAll('[data-unlinked-photo]')].map((b) => b.getAttribute('data-unlinked-photo'))).toEqual(['a6']);
    const lastStage = [...host!.querySelectorAll('[data-stage]')].at(-1)!;
    const add = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage')!;
    expect(lastStage.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sec.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is not there when every treatment photo is on a step', async () => {
    await show('track', newCase(), PHOTOS().filter((p) => p.id !== 'a6'));
    expect(host!.querySelector('[data-unlinked-photos]')).toBeNull();
  });

  it('one more tap after the picture puts it on the step that is next, and the strip and the count follow', async () => {
    await show('track');
    await pointerDown(host!.querySelector('[data-unlinked-photo="a6"]')!);
    await tap(menuItem(/Put on “Bond upper”/));
    await settle(30);
    expect(linked('p:0|bond upper')).toEqual([{ id: 'a3', r: 'd' }, { id: 'a6', r: 'd' }]);
    expect(events.trackJourneyStepPhoto).toHaveBeenCalledTimes(1);
    expect(host!.querySelector('[data-unlinked-photos]')).toBeNull();
    expect(thumbsOf('Bond upper').map((t) => t.getAttribute('data-step-photo'))).toEqual(['a3', 'a6']);
  });

  it('can put it on any other step with what it shows, from a list of the steps under their stages', async () => {
    await show('track');
    await pointerDown(host!.querySelector('[data-unlinked-photo="a6"]')!);
    await tap(menuItem(/Put on another step/));
    await settle(30);
    expect(dialog()!.textContent).toContain('Put the photo on a step');
    expect([...dialog()!.querySelectorAll('[data-put-step]')].map((b) => b.textContent)).toEqual(['Extractions', 'Bond upper', 'Scaling', 'Polish', 'Gap closing visit']);
    await tap([...dialog()!.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Before'));
    await tap(dialog()!.querySelector('[data-put-step="polish"]'));
    await settle(30);
    expect(linked('p:0|polish')).toEqual([{ id: 'a6', r: 'b' }]);
    expect(dialog()).toBeNull();
    expect(host!.querySelector('[data-unlinked-photos]')).toBeNull();
  });

  it('a photo taken off a step by its menu shows up here at once', async () => {
    await show('track');
    await pointerDown(thumbsOf('Scaling')[0]!);
    await tap(menuItem(/Remove from step/));
    await settle(30);
    expect([...host!.querySelectorAll('[data-unlinked-photo]')].map((b) => b.getAttribute('data-unlinked-photo'))).toEqual(['a5', 'a6']);
  });

  it('views and deletes (after a Yes) from its menu too', async () => {
    await show('track');
    await pointerDown(host!.querySelector('[data-unlinked-photo="a6"]')!);
    await tap(menuItem(/View photo/));
    await settle(20);
    expect(useLightbox.getState().items.map((i) => i.caption)).toEqual(['a6.jpg']);
    await pointerDown(host!.querySelector('[data-unlinked-photo="a6"]')!);
    await tap(menuItem(/Delete photo/));
    await settle(20);
    expect(svc.deletePhoto).not.toHaveBeenCalled();
    await tap(dialogButton(/^Delete photo$/));
    await settle(20);
    expect(svc.deletePhoto).toHaveBeenCalledWith('a6');
  });
});

describe('what Track keeps', () => {
  it('"Add teeth" keeps its place under the steps of the stage', async () => {
    await show('track');
    const add = stageEl().querySelector<HTMLElement>('[data-step-teeth-open]')!;
    expect(add.textContent).toContain('Add teeth');
    expect(add.className).toContain('pointer-coarse:min-h-11');
    await tap(add);
    await settle(30);
    expect(dialog()).not.toBeNull();
  });

  it('on a phone the date (or "Next") goes under the name; from 640 px it stays on the line before the camera', async () => {
    await show('track');
    const date = rowNamed('Extractions').querySelector<HTMLElement>('[data-row-date]')!;
    expect(date.className).toContain('max-sm:order-1');
    expect(date.className).toContain('max-sm:basis-full');
    expect(date.className).toContain('sm:contents');
    expect(date.compareDocumentPosition(cameraOf('Extractions')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const word = rowNamed('Bond upper').querySelector<HTMLElement>('[data-row-word]')!;
    expect(word.textContent).toBe('Next');
    expect(word.className).toContain('max-sm:basis-full');
    // the camera, the tick and the "…" never leave the line of the name
    expect(cameraOf('Extractions').className).not.toContain('max-sm:');
  });
});

describe('in Arabic (right to left)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });
  it('writes the words in Arabic: the camera, the sheet, the marks under the step and the "not on a step" strip', async () => {
    await show('track');
    expect(cameraOf('Polish').getAttribute('aria-label')).toBe('إضافة صورة إلى Polish');
    expect(thumbsOf('Extractions').map((t) => t.textContent)).toEqual(['قبل', 'بعد']);
    expect(host!.querySelector('[data-unlinked-photos]')!.textContent).toContain('ليست على خطوة بعد');
    await tap(cameraOf('Polish'));
    await settle(20);
    expect(dialog()!.textContent!.replace(/[\u2066-\u2069]/g, '')).toContain('إضافة صورة إلى: Polish');
    expect(dialog()!.querySelector('select')).toBeNull();
    expect(dialogButton(/الكاميرا أو الملفات/)).toBeDefined();
    expect(dialogButton(/من صور هذه الحالة/)).toBeDefined();
  });
});
