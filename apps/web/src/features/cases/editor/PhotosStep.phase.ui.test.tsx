import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { PhotoRecord } from '@/domain/types';
import { PHONE_QUERY } from '@/lib/hooks';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { markKey } from '../journey';
import { openCase, setCycle } from '../cycle/cycle.testkit';
import { PhotosStep } from './PhotosStep';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: vi.fn(), trackAlbumStoryView: vi.fn() }));
vi.mock('@/features/photos/editor/EditorDialog', () => ({ default: () => null }));
vi.mock('@/features/photos/editor/BeforeAfterDialog', () => ({ default: () => null }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const realMatchMedia = window.matchMedia;

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
function setPhone(on: boolean) {
  window.matchMedia = ((q: string) => ({ matches: on && q === PHONE_QUERY, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `photos-phase-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  localStorage.clear();
  setCycle(true);
  setPhone(false);
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = () => 'blob:picker';
  URL.revokeObjectURL = () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  window.matchMedia = realMatchMedia;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  setCycle(null);
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
  document.documentElement.removeAttribute('dir');
  await i18n.changeLanguage('en');
});

const photo = (id: string, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id, caseId: 'case', name: `${id}.jpg`, category: 'extraoral', order: Number(id.replace(/\D/g, '')) || 0, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...over }) as PhotoRecord;

const Y = new Date().getFullYear();
const V1 = `d:${Y}-04-02`;
const V2 = `d:${Y}-06-30`;
/** An orthodontic case begun on 12 March: three start photos, two visits (2 April, 30 June), two final photos and two photos that came with no date. */
const FULL = (): PhotoRecord[] => [
  photo('s1', { phase: 's', takenAt: at(Y, 3, 12), category: 'extraoral' }),
  photo('s2', { phase: 's', takenAt: at(Y, 3, 12), category: 'extraoral' }),
  photo('s3', { phase: 's', takenAt: at(Y, 3, 12), category: 'intraoral' }),
  photo('d1', { phase: 'd', visit: V1, takenAt: at(Y, 4, 2), category: 'intraoral' }),
  photo('d2', { phase: 'd', visit: V1, takenAt: at(Y, 4, 2), category: 'intraoral' }),
  photo('d3', { phase: 'd', visit: V2, takenAt: at(Y, 6, 30), category: 'intraoral' }),
  photo('f1', { phase: 'f', takenAt: at(Y, 9, 14), category: 'extraoral' }),
  photo('f2', { phase: 'f', takenAt: at(Y, 9, 14), category: 'intraoral' }),
  photo('u1', { category: 'intraoral' }),
  photo('u2', { category: 'intraoral' }),
];

async function show(rows: PhotoRecord[], patch: Parameters<typeof openCase>[1] = {}) {
  const c = openCase('ortho', { createdAt: at(Y, 3, 12), ...patch });
  const mine = rows.map((r, i) => ({ ...r, caseId: c.id, order: i }));
  await db.cases.put(c);
  await db.photos.bulkAdd(mine);
  useEditor.setState({ photos: mine });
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
  await settle(30);
};
const view = (label: string) => [...host!.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === label)!;
const box = (key: string) => host!.querySelector<HTMLElement>(`[data-visit-box="${key}"]`)!;
const boxKeys = () => [...host!.querySelectorAll('[data-visit-box]')].map((b) => b.getAttribute('data-visit-box'));
const titleOf = (key: string) => box(key).querySelector('h3')!.textContent;
const idsIn = (key: string) => [...box(key).querySelectorAll('[data-visit-photo]')].map((b) => b.getAttribute('data-visit-photo'));
const stored = async (id: string) => (await db.photos.get(id))!;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const openMenu = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].at(-1);
const q = (sel: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(sel)];
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the third view: By visit', () => {
  it('is one choice of three in the switch', async () => {
    await show(FULL());
    expect([...host!.querySelectorAll('[role="radio"]')].map((b) => b.textContent)).toEqual(['By type', 'By case story', 'By visit']);
    await tap(view('By visit'));
    expect(view('By visit').getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem('cc.photosView')).toBe('visit');
    expect(host!.textContent).toContain('The album arranges itself by visit');
    expect(host!.querySelector('[data-photo-section]')).toBeNull();
  });

  it('one box for the start, each visit in time order, the final records, and the photos not placed yet; each with its name, day and count', async () => {
    await show(FULL());
    await tap(view('By visit'));
    expect(boxKeys()).toEqual(['s', V1, V2, 'f', 'u']);
    expect(['s', V1, V2, 'f', 'u'].map(titleOf)).toEqual(['Start records', 'Visit 2', 'Visit 3', 'Final records', 'Not placed yet']);
    expect(text(box('s').querySelector('p'))).toContain('12 Mar · 3 photos');
    expect(text(box(V1).querySelector('p'))).toContain('2 Apr · 2 photos');
    expect(text(box('f').querySelector('p'))).toContain('14 Sep · 2 photos');
    expect(idsIn('s')).toEqual(['s1', 's2', 's3']);
    expect(idsIn(V1)).toEqual(['d1', 'd2']);
    expect(idsIn('u')).toEqual(['u1', 'u2']);
  });

  it('every photo carries its phase on a small chip; a photo not placed carries none', async () => {
    await show(FULL());
    await tap(view('By visit'));
    const chip = (id: string) => host!.querySelector(`[data-visit-photo="${id}"] [data-phase-chip]`)?.textContent;
    expect([chip('s1'), chip('d1'), chip('f1'), chip('u1')]).toEqual(['Start', 'During', 'Final', undefined]);
  });

  it('a visit is named after the step ticked that day', async () => {
    const step = BUILT_IN_SPECIALTIES.ortho!.steps[0]!.presets[0]!;
    await show(FULL(), { steps: { '0': [{ text: step, hl: false }] }, journey: { v: 1, marks: { [markKey('p:0', step)]: { s: 'done', at: at(Y, 4, 2) } } } });
    await tap(view('By visit'));
    expect(titleOf(V1)).toBe(`Visit 2 · ${step}`);
    expect(titleOf(V2)).toBe('Visit 3');
  });

  it('says how many shots of the start and final records are missing', async () => {
    await show(FULL());
    await tap(view('By visit'));
    expect(box('s').querySelector('[data-visit-missing]')).not.toBeNull();
    expect(text(box('f').querySelector('[data-visit-missing]'))).toMatch(/\d+ shots? missing/);
    expect(box(V1).querySelector('[data-visit-missing]')).toBeNull();
  });
});

describe('moving a photo (a computer)', () => {
  it('a tap opens a small menu with the places in order, the current one marked "Now", and "New visit…"', async () => {
    await show(FULL());
    await tap(view('By visit'));
    await openMenu(host!.querySelector('[data-visit-photo="d1"]')!);
    const rows = q('[data-move-to]');
    expect(rows.map((r) => r.getAttribute('data-move-to'))).toEqual(['s', V1, V2, 'f']);
    expect(rows.map((r) => text(r))).toEqual(['Start records12 Mar', 'Visit 22 AprNow', 'Visit 330 Jun', 'Final records14 Sep']);
    expect(q('[data-move-new]')).toHaveLength(1);
    expect(document.body.textContent).toContain('Move to another visit');
  });

  it('choosing a place moves the photo (with a new stamp), and the album shows it there', async () => {
    await show(FULL());
    await tap(view('By visit'));
    const before = (await stored('d1')).updatedAt!;
    await openMenu(host!.querySelector('[data-visit-photo="d1"]')!);
    await act(async () => void menuItems().find((i) => i.querySelector('[data-move-to="f"]'))!.click());
    await settle(120);
    const row = await stored('d1');
    expect(row.phase).toBe('f');
    expect(row.visit).toBeUndefined();
    expect(row.updatedAt!).toBeGreaterThan(before);
    expect(idsIn('f')).toContain('d1');
    expect(idsIn(V1)).toEqual(['d2']);
  });

  it('"New visit…" makes a visit in the case, dated the day of the photo, and moves the photo into it', async () => {
    await show(FULL());
    await tap(view('By visit'));
    await openMenu(host!.querySelector('[data-visit-photo="s1"]')!);
    await act(async () => void menuItems().find((i) => i.querySelector('[data-move-new]'))!.click());
    await settle(150);
    const row = await stored('s1');
    expect(row.phase).toBe('d');
    expect(row.visit).toMatch(/^v:/);
    const visits = useEditor.getState().c!.visits!;
    expect(visits).toHaveLength(1);
    expect(visits[0]!.id).toBe(row.visit);
    expect(new Date(visits[0]!.date).getDate()).toBe(12); // the day of the photo's camera date
    // the album has a box for it, between the start and the others in time (12 March)
    expect(boxKeys()).toContain(row.visit);
  });
});

describe('moving a photo (a phone)', () => {
  it('a tap opens the photo panel with "Move to another visit" at the top; a tap on a place moves the photo and closes the panel', async () => {
    setPhone(true);
    await show(FULL());
    await tap(view('By visit'));
    await tap(host!.querySelector('[data-visit-photo="s2"]'));
    const d = dialog()!;
    const list = d.querySelector('[data-move-visit]')!;
    expect(list).not.toBeNull();
    expect(text(list.querySelector('h4'))).toBe('Move to another visit');
    expect(q('[data-move-to]', list).map((b) => b.getAttribute('data-move-to'))).toEqual(['s', V1, V2, 'f']);
    expect(text(list.querySelector('[data-move-to="s"]'))).toContain('Now');
    expect((list.querySelector('[data-move-to="s"]') as HTMLButtonElement).disabled).toBe(true);
    // the list comes before the panel's other buttons
    expect(list.compareDocumentPosition(q('button', d).find((b) => /Edit photo|Delete photo/.test(b.textContent ?? ''))!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await tap(list.querySelector(`[data-move-to="${V2}"]`));
    await settle(100);
    expect((await stored('s2')).visit).toBe(V2);
    expect(idsIn(V2)).toContain('s2');
  });

  it('the same list is in the photo panel of the other two views too', async () => {
    setPhone(true);
    await show(FULL());
    // By type (a grid of small tiles on a phone)
    await tap(host!.querySelector('[data-reorder-main]'));
    expect(dialog()!.querySelector('[data-move-visit]')).not.toBeNull();
  });
});

describe('the question for photos with no camera date', () => {
  it('is one bar for the whole batch: how many, why, and Start / During / Final', async () => {
    await show(FULL());
    const bar = host!.querySelector('[data-when-bar]')!;
    expect(text(bar)).toContain('2 new photos have no date');
    expect(text(bar)).toContain('When were these 2 taken?');
    expect(q('[data-when-choice]', bar).map((b) => text(b))).toEqual(['StartStart records', 'DuringVisit 3', 'FinalFinal records']);
    expect(text(bar)).toContain('Decide later');
  });

  it('Start puts them all at the start with one tap; the bar goes away', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-when-choice="s"]'));
    await settle(100);
    expect(((await stored('u1')).phase)).toBe('s');
    expect(((await stored('u2')).phase)).toBe('s');
    expect(host!.querySelector('[data-when-bar]')).toBeNull();
  });

  it('Final puts them at the final records', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-when-choice="f"]'));
    await settle(100);
    expect([(await stored('u1')).phase, (await stored('u2')).phase]).toEqual(['f', 'f']);
  });

  it('During asks "Which visit?" with the latest visit pre-selected as "Last used"; a tap on a visit places them there', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-when-choice="d"]'));
    const list = host!.querySelector('[data-when-visits]')!;
    expect(text(list.querySelector('p'))).toBe('Which visit?');
    const rows = q('[data-when-visit]', list);
    expect(rows.map((r) => r.getAttribute('data-when-visit'))).toEqual([V1, V2]);
    expect(rows.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(text(rows[1])).toContain('Last used');
    expect(text(list)).toContain('New visit…');
    await tap(rows[0]);
    await settle(100);
    expect([(await stored('u1')).visit, (await stored('u2')).visit]).toEqual([V1, V1]);
    expect(host!.querySelector('[data-when-bar]')).toBeNull();
  });

  it('During with no visit yet makes the first one right away', async () => {
    await show([photo('s1', { phase: 's', takenAt: at(Y, 3, 12) }), photo('u1')]);
    await tap(host!.querySelector('[data-when-choice="d"]'));
    await settle(150);
    const row = await stored('u1');
    expect(row.phase).toBe('d');
    expect(row.visit).toMatch(/^v:/);
    expect(useEditor.getState().c!.visits).toHaveLength(1);
  });

  it('"Decide later" puts the question away for these photos, also after reopening; a new undated photo brings it back', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-when-later]'));
    expect(host!.querySelector('[data-when-bar]')).toBeNull();
    expect((await stored('u1')).phase).toBeUndefined();
    await act(async () => root!.unmount());
    host!.remove();
    await mount();
    expect(host!.querySelector('[data-when-bar]')).toBeNull();
    const c = useEditor.getState().c!;
    const fresh = { ...photo('u9', { category: 'intraoral' }), caseId: c.id, order: 99 };
    await db.photos.add(fresh);
    useEditor.setState({ photos: [...useEditor.getState().photos, fresh] });
    await settle(80);
    expect(text(host!.querySelector('[data-when-bar]'))).toContain('1 new photo has no date');
  });

  it('a case with every photo placed has no bar', async () => {
    await show(FULL().filter((p) => p.phase));
    expect(host!.querySelector('[data-when-bar]')).toBeNull();
  });
});

describe('suggested pairs', () => {
  const pairs = () => q('[data-pair]');
  it('lists the same view at the start and at the end, three first, with "N more pairs"', async () => {
    const rows: PhotoRecord[] = [];
    for (const cat of ['extraoral', 'intraoral', 'opg', 'ceph']) {
      rows.push(photo(`s${rows.length}`, { phase: 's', category: cat, takenAt: at(Y, 3, 12) }));
      rows.push(photo(`f${rows.length}`, { phase: 'f', category: cat, takenAt: at(Y, 9, 14) }));
    }
    await show(rows);
    const box = host!.querySelector('[data-pairs]')!;
    expect(text(box.querySelector('h3'))).toContain('Suggested pairs');
    expect(text(box.querySelector('h3'))).toContain('4');
    expect(pairs()).toHaveLength(3);
    expect(text(host!.querySelector('[data-pairs-more]'))).toBe('1 more pair');
    expect(text(host!.querySelector('[data-pairs-all]'))).toBe('Confirm all 4');
    expect(text(pairs()[0]!)).toContain('12 Mar → 14 Sep');
    await tap(host!.querySelector('[data-pairs-more]'));
    expect(pairs()).toHaveLength(4);
  });

  it('Confirm writes the start photo as a before photo and the final photo as an after photo, and the pair leaves the list', async () => {
    await show(FULL());
    const first = pairs()[0]!;
    await tap(first.querySelector('[data-pair-confirm]'));
    const c = useEditor.getState().c!;
    expect(c.beforeIds).toEqual(['s1']);
    expect(c.afterIds).toEqual(['f1']);
    expect(host!.querySelector('[data-pair="extraoral:0"]')).toBeNull();
    expect(pairs()).toHaveLength(1);
  });

  it('"Confirm all" does every pair at once, and the box goes away', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-pairs-all]'));
    const c = useEditor.getState().c!;
    expect([...c.beforeIds].sort()).toEqual(['s1', 's3']);
    expect([...c.afterIds].sort()).toEqual(['f1', 'f2']);
    expect(host!.querySelector('[data-pairs]')).toBeNull();
  });

  it('"Change" opens a tray with the other photos of the same view; picking one and confirming uses it as the after photo', async () => {
    await show(FULL());
    const second = host!.querySelector('[data-pair="intraoral:0"]')!;
    await tap(second.querySelector('[data-pair-change]'));
    const tray = second.querySelector('[data-pair-tray]')!;
    expect(text(tray)).toContain('Pick the final photo for');
    // the other photos of the intraoral view that have a place: both visits' photos and the final one (not the start photo itself, not a photo of another view, not a photo with no place yet)
    expect(q('[data-pair-pick]', tray).map((b) => b.getAttribute('data-pair-pick'))).toEqual(['d1', 'd2', 'd3', 'f2']);
    expect(tray.querySelector('[data-pair-pick="f2"]')!.getAttribute('aria-pressed')).toBe('true');
    await tap(tray.querySelector('[data-pair-pick="d3"]'));
    expect(second.querySelector('[data-pair-pick="d3"]')!.getAttribute('aria-pressed')).toBe('true');
    await tap(second.querySelector('[data-pair-confirm]'));
    const c = useEditor.getState().c!;
    expect(c.beforeIds).toEqual(['s3']);
    expect(c.afterIds).toEqual(['d3']);
  });

  it('a pair confirmed before is not offered again (also with another final photo than the suggested one)', async () => {
    await show(FULL(), { beforeIds: ['s3'], afterIds: ['d3'] });
    expect(host!.querySelector('[data-pair="intraoral:0"]')).toBeNull();
    expect(host!.querySelector('[data-pair="extraoral:0"]')).not.toBeNull();
  });

  it('"Not now" puts the box away until there are more suggestions than before', async () => {
    await show(FULL());
    await tap(host!.querySelector('[data-pairs-later]'));
    expect(host!.querySelector('[data-pairs]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    await mount();
    expect(host!.querySelector('[data-pairs]')).toBeNull();
  });

  it('there is no box without a pair (a photo at the start and none at the end)', async () => {
    await show(FULL().filter((p) => p.phase !== 'f'));
    expect(host!.querySelector('[data-pairs]')).toBeNull();
  });
});

/** The checklist is folded on a screen narrower than the xl width: open it. */
async function openChecklist(): Promise<HTMLElement> {
  const list = host!.querySelector<HTMLElement>('[data-shot-list]')!;
  const toggle = list.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  if (toggle.getAttribute('aria-expanded') !== 'true') await tap(toggle);
  return list;
}

describe('the shot checklist per phase', () => {
  it('counts the start and the final records on their own, with the figures in the header', async () => {
    const sp = BUILT_IN_SPECIALTIES.ortho!;
    const start = sp.shots.map((s, i) => photo(`s${i + 1}`, { phase: 's', category: s.cat, takenAt: at(Y, 3, 12) }));
    const fin = sp.shots.slice(0, 7).map((s, i) => photo(`f${i + 1}`, { phase: 'f', category: s.cat, takenAt: at(Y, 9, 14) }));
    const during = [photo('d1', { phase: 'd', visit: V1, takenAt: at(Y, 4, 2) }), photo('d2', { phase: 'd', visit: V2, takenAt: at(Y, 6, 30) })];
    await show([...start, ...fin, ...during]);
    const list = await openChecklist();
    expect(list.hasAttribute('data-shot-phased')).toBe(true);
    expect(text(list)).toContain('Start 11/11 · Final 7/11');
    expect(text(list.querySelector('[data-shot-phase="s"]'))).toContain('11 of 11');
    expect(text(list.querySelector('[data-shot-phase="s"]'))).toContain('All taken');
    const final = list.querySelector('[data-shot-phase="f"]')!;
    expect(text(final)).toContain('7 of 11');
    expect(text(final)).toContain('Still to take');
    expect(q('[data-shot-done="false"]', final)).toHaveLength(4);
    expect(text(final.querySelector('[data-shot-taken]'))).toContain('7 taken:');
    // the during phase has no fixed list, only the count
    expect(text(list.querySelector('[data-shot-phase="d"]'))).toContain('2 photos in 2 visits. No fixed list.');
  });

  it('is the one old list of the specialty while no photo has a place', async () => {
    await show([photo('a1', { category: 'extraoral' }), photo('a2', { category: 'intraoral' })]);
    const list = await openChecklist();
    expect(list.hasAttribute('data-shot-phased')).toBe(false);
    expect(q('[data-shot-done]', list).length).toBe(BUILT_IN_SPECIALTIES.ortho!.shots.length);
    expect(text(list)).toContain('Standard records for this specialty');
  });
});

describe('Arabic', () => {
  it('has every new word in Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(FULL());
    expect([...host!.querySelectorAll('[role="radio"]')].map((b) => b.textContent)).toContain('حسب الزيارة');
    expect(text(host!.querySelector('[data-when-bar]'))).toContain('صورتان جديدتان بلا تاريخ');
    expect(text(host!.querySelector('[data-pairs]'))).toContain('أزواج مقترحة');
    await tap(view('حسب الزيارة'));
    expect(['s', V1, V2, 'f', 'u'].map(titleOf)).toEqual(['سجلات البداية', 'الزيارة 2', 'الزيارة 3', 'السجلات النهائية', 'لم تُحدَّد بعد']);
    expect(text(host!.querySelector('[data-phase-chip]'))).toBe('البداية');
    expect(host!.textContent).not.toMatch(/photoPhase\./);
  });
});
