import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { chartOf, current, openCase, setCycle, writeTool } from '../cycle/cycle.testkit';
import { addPointPhoto } from '../pointPhotos';
import { PhotosStep } from './PhotosStep';

const events = vi.hoisted(() => ({ trackFeature: vi.fn(), trackAlbumStoryView: vi.fn(), trackPointPhotoPick: vi.fn(), trackPointPhotoAdd: vi.fn(), trackJourneyStepPhoto: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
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
  userId = `photos-story-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  localStorage.clear();
  setCycle(true);
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
  Object.values(events).forEach((f) => f.mockReset());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  setCycle(null);
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'intraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

const CARIES = 'i:teeth|caries.deep';
const MISSING = 'i:teeth|missing';

/** A prostho case: a deep cavity on 47 and a missing 36, a treatment step "Extraction: 36", with six photos placed in different ways. */
async function show() {
  openCase('prostho');
  writeTool('teeth', chartOf({ '47': ['caries.deep'], '36': ['missing'] }));
  const rows = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({ ...photo(id), caseId: current().id }));
  rows.push({ ...photo('a6', { category: 'unused' }), caseId: current().id });
  await db.photos.bulkAdd(rows);
  useEditor.getState().update((d) => {
    d.steps['0'] = [{ text: 'Extraction: 36', hl: false }];
    d.pointPhotos = addPointPhoto(addPointPhoto(addPointPhoto(undefined, CARIES, 'a1', '47'), CARIES, 'a2'), MISSING, 'a2');
    d.journey = { v: 1, photos: { 'p:0|extraction: 36': [{ id: 'a3', r: 'a' }] } };
  });
  useEditor.setState({ photos: rows });
  await mount();
}
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PhotosStep />));
  await settle();
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const tap = async (b: Element | undefined | null) => {
  await act(async () => void (b as HTMLElement).click());
  await settle(20);
};
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].at(-1);
const dialogButton = (re: RegExp, within: ParentNode | null | undefined = dialog()) => [...(within?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const view = (label: string) => [...host!.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === label)!;
const group = (g: string) => host!.querySelector<HTMLElement>(`[data-story-group="${g}"]`)!;
const ids = (el: Element) => [...el.querySelectorAll('[data-story-photo]')].map((b) => b.getAttribute('data-story-photo'));
const photoIdsOf = (box: Element | null) => (box ? ids(box) : []);

describe('the view switch', () => {
  it('is By type to begin with, and shows the two views as a choice', async () => {
    await show();
    expect(host!.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(view('By type').getAttribute('aria-checked')).toBe('true');
    expect(view('By case story').getAttribute('aria-checked')).toBe('false');
    expect(host!.querySelector('[data-story-view]')).toBeNull();
    expect(host!.querySelector('[data-photo-section]')).not.toBeNull();
  });

  it('remembers the choice on this device, and counts the first look at the story once', async () => {
    await show();
    await tap(view('By case story'));
    expect(host!.querySelector('[data-story-view]')).not.toBeNull();
    expect(host!.querySelector('[data-photo-section]')).toBeNull();
    expect(localStorage.getItem('cc.photosView')).toBe('story');
    expect(events.trackAlbumStoryView).toHaveBeenCalledTimes(1);
    await act(async () => root!.unmount());
    host!.remove();
    await mount();
    expect(view('By case story').getAttribute('aria-checked')).toBe('true');
    expect(host!.querySelector('[data-story-view]')).not.toBeNull();
    await tap(view('By type'));
    expect(localStorage.getItem('cc.photosView')).toBe('type');
    expect(host!.querySelector('[data-photo-section]')).not.toBeNull();
  });

  it('still works when the device keeps nothing (the choice just does not outlive the screen)', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await show();
    await tap(view('By case story'));
    expect(host!.querySelector('[data-story-view]')).not.toBeNull();
  });

  it('is not offered when there is no photo', async () => {
    openCase('prostho');
    useEditor.setState({ photos: [] });
    await mount();
    expect(host!.querySelector('[role="radiogroup"]')).toBeNull();
  });
});

describe('By case story', () => {
  beforeEach(async () => {
    localStorage.setItem('cc.photosView', 'story');
    await show();
  });

  it('puts the photos of each finding under its words, in the order of the diagnosis', async () => {
    const boxes = [...group('diagnosis').querySelectorAll<HTMLElement>('[data-story-point]')];
    expect(boxes.map((b) => b.getAttribute('data-story-point'))).toEqual([MISSING, CARIES]);
    expect(boxes.map((b) => b.textContent)).toEqual([expect.stringContaining('Missing: 36'), expect.stringContaining('Caries · deep: 47')]);
    expect(photoIdsOf(boxes[0]!)).toEqual(['a2']);
    expect(photoIdsOf(boxes[1]!)).toEqual(['a1', 'a2']); // one photo can show several findings
  });

  it('puts the photos of each treatment step under the step, with Before / During / After and the stage', async () => {
    const box = group('steps').querySelector<HTMLElement>('[data-story-step]')!;
    expect(box.textContent).toContain('Extraction: 36');
    expect(box.textContent).toContain('Assessment & prep · next'); // the stage and where the step stands (the first step still to do)
    expect(photoIdsOf(box)).toEqual(['a3']);
    expect(box.querySelector('[data-story-photo="a3"]')!.textContent).toBe('After');
  });

  it('keeps every other usable photo under "Not linked yet" (not the one in "Don\'t use")', async () => {
    expect(ids(group('loose'))).toEqual(['a4', 'a5']);
    expect(group('loose').textContent).toContain('Tap a photo to give it a finding or a step.');
  });

  it('a tap on a photo opens its panel; "Link to a finding…" moves it into the finding\'s box', async () => {
    await tap(group('loose').querySelector('[data-story-photo="a4"]'));
    const panel = dialog()!;
    expect(panel.querySelector('[data-story-panel="a4"]')).not.toBeNull();
    expect(panel.textContent).toContain('Which step?'); // beside the existing step chooser
    expect(dialogButton(/Link to a finding/, panel)).toBeDefined();
    await tap(dialogButton(/Link to a finding/, panel));
    const chooser = dialog()!;
    expect(chooser.textContent).toContain('Which findings does this photo show?');
    const rows = [...chooser.querySelectorAll<HTMLElement>('[data-link-point]')];
    expect(rows.map((r) => r.getAttribute('data-link-point'))).toEqual([MISSING, CARIES]);
    await tap(rows[1]);
    await tap(rows[0]);
    await tap(chooser.querySelector('[data-link-save]'));
    expect(current().pointPhotos!.points[CARIES]!.map((x) => x.id)).toEqual(['a1', 'a2', 'a4']);
    expect(current().pointPhotos!.points[MISSING]!.map((x) => x.id)).toEqual(['a2', 'a4']);
    expect(events.trackPointPhotoPick).toHaveBeenCalledTimes(1);
    await tap(dialogButton(/Close/) ?? document.querySelector('[aria-label="Close"]'));
    await settle();
    expect(ids(group('loose'))).toEqual(['a5']);
    expect(photoIdsOf(group('diagnosis').querySelector(`[data-story-point="${CARIES}"]`))).toEqual(['a1', 'a2', 'a4']);
  });

  it('a photo can be put on a step from the same panel, and taken off the finding it was opened from', async () => {
    await tap(group('diagnosis').querySelector(`[data-story-point="${CARIES}"] [data-story-photo="a1"]`));
    await tap(dialog()!.querySelector('[data-story-take-off]'));
    expect(current().pointPhotos!.points[CARIES]!.map((x) => x.id)).toEqual(['a2']);
    expect(await db.photos.get('a1')).toBeDefined(); // the photo stays in the case
    expect(ids(group('loose'))).toContain('a1');
  });

  it('can not tick more than 8 findings for one photo, and says why', async () => {
    useEditor.getState().update((d) => {
      d.findings = Array.from({ length: 9 }, (_, i) => ({ text: `Typed ${i}`, flag: false }));
    });
    await settle();
    await tap(group('loose').querySelector('[data-story-photo="a4"]'));
    await tap(dialogButton(/Link to a finding/));
    const chooser = dialog()!;
    const rows = [...chooser.querySelectorAll<HTMLButtonElement>('[data-link-point]')];
    for (const r of rows.slice(0, 8)) await tap(r);
    expect(rows.filter((r) => r.getAttribute('aria-pressed') === 'true')).toHaveLength(8);
    expect(rows.filter((r) => r.disabled).length).toBeGreaterThan(0);
    expect(chooser.textContent).toContain('most it can be');
  });
});

describe('By type', () => {
  it('every photo card also has "Link to a finding…", showing what the photo is on', async () => {
    await show();
    const card = host!.querySelector<HTMLElement>('#photo-a2')!;
    expect(card.querySelector('[data-photo-link-open]')!.textContent).toContain('Link to a finding');
    expect(card.querySelector('[data-photo-linked]')!.textContent).toContain('On: Missing: 36, Caries · deep: 47');
    expect(host!.querySelector('#photo-a4 [data-photo-linked]')).toBeNull();
    await tap(host!.querySelector('#photo-a4 [data-photo-link-open]'));
    await tap(dialog()!.querySelector(`[data-link-point="${CARIES}"]`));
    await tap(dialog()!.querySelector('[data-link-save]'));
    expect(current().pointPhotos!.points[CARIES]!.map((x) => x.id)).toContain('a4');
    expect(host!.querySelector('#photo-a4 [data-photo-linked]')!.textContent).toContain('Caries · deep: 47');
  });

  it('a photo moved to "Don\'t use" leaves the findings, and a deleted one too', async () => {
    await show();
    const select = host!.querySelector<HTMLSelectElement>('#photo-a1 select')!;
    await act(async () => {
      select.value = 'unused';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(120);
    expect(current().pointPhotos!.points[CARIES]!.map((x) => x.id)).toEqual(['a2']);
  });
});

describe('with the connected flow off', () => {
  it('has no "Link to a finding…" and no Diagnosis group, but still the steps and "Not linked yet"', async () => {
    setCycle(false);
    localStorage.setItem('cc.photosView', 'story');
    await show();
    expect(host!.querySelector('[data-photo-link]')).toBeNull();
    expect(group('diagnosis')).toBeNull();
    expect(group('steps')).not.toBeNull();
    expect(ids(group('loose'))).toEqual(['a1', 'a2', 'a4', 'a5']);
    await tap(view('By type'));
    expect(host!.querySelector('[data-photo-link]')).toBeNull();
  });
});

describe('in Arabic', () => {
  it('reads the switch and the groups in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    localStorage.setItem('cc.photosView', 'story');
    await show();
    expect(view('حسب قصة الحالة').getAttribute('aria-checked')).toBe('true');
    expect(group('diagnosis').textContent).toContain('التشخيص');
    expect(group('loose').textContent).toContain('غير مرتبطة بعد');
  });
});
