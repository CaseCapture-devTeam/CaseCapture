import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { PhotoRecord } from '@/domain/types';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { CephReadCancelled } from '@/features/photos/cephRead';
import type { CephKey, CephParse } from '@/features/photos/cephParse';
import type { CephReadOptions } from '@/features/photos/ceph/types';
import { EngineError } from '@/features/reader/engine';
import { CephReadDialog, type CephReadDialogProps } from './CephReadDialog';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from '../ui.testkit';
import { ROW_BOX, fakeDoc, fakeRaster, fakeReader, parseOf, reading, type FakeReader } from './testkit';

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: track }));
const loadFullPhotoBlob = vi.hoisted(() => vi.fn(async (_id: string, p: { blob: Blob }) => p.blob));
vi.mock('../cephPhotos', () => ({ loadFullPhotoBlob }));

const KEYS: CephKey[] = ['sna', 'snb', 'anb', 'wits', 'fma', 'lafh', 'impa', 'interincisal'];

let applied: Partial<Record<CephKey, number>>[] = [];

function Host({ fake, current = {}, keys = KEYS }: { fake: FakeReader; current?: CephReadDialogProps['current']; keys?: CephKey[] }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-testid="reopen" onClick={() => setOpen(true)} />
      <CephReadDialog open={open} onOpenChange={setOpen} current={current} keys={keys} onApply={(v) => applied.push(v)} specialty="ortho" reader={fake.reader} />
    </>
  );
}

const photo = (id: string, category: string, order: number, orig?: Blob): PhotoRecord => ({
  id, caseId: 'c1', name: `${id}.jpg`, category, order, cover: false, w: 100, h: 100,
  blob: new Blob([id]), thumb: new Blob([id]), mime: 'image/jpeg', createdAt: 1, ...(orig ? { orig } : {}),
});

const choose = (testId: string, f: File) => {
  const input = $<HTMLInputElement>(`[data-testid="${testId}"]`)!;
  Object.defineProperty(input, 'files', { value: [f], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const pdf = () => new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });
const png = () => new File(['png'], 'report.png', { type: 'image/png' });
const pickFile = async (f: File = pdf()) => {
  choose('ceph-file', f);
  await flush(30);
};

const row = (key: string) => $<HTMLElement>(`[data-reading="${key}"]`);
const tick = (key: string) => $<HTMLInputElement>('input[type="checkbox"]', row(key)!);
const field = (key: string) => $<HTMLInputElement>('input[inputmode="decimal"]', row(key)!)!;
const text = () => document.body.textContent ?? '';
/** Labels carry invisible direction marks around numbers (for Arabic): compare without them. */
const plain = (s: string | null) => (s ?? '').replace(/[⁦-⁩]/g, '');
const frame = () => $<HTMLElement>('[data-crop-frame]')!;
const pointer = (el: Element, type: string, x: number, y: number) =>
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  });
const arrow = (el: Element, k: string, shiftKey = false) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
  });

/** A PDF with the four readings that exercise the pre-tick rule. */
const RULE_PARSE = () =>
  parseOf([
    reading('sna', 84.5), // verified, exact, no flags, empty -> ticked
    reading('snb', 79.2, { verified: 'none' }), // single reading -> not ticked
    reading('wits', 3.1, { labelMatch: 'fuzzy' }), // fuzzy name -> not ticked
    reading('impa', 97, { flags: ['column-guess'] }), // flagged -> not ticked
    reading('fma', 30, {}), // replace (field already has 28) -> not ticked
  ]);

beforeAll(async () => {
  setupDom();
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => undefined;
  await openUserDb('ceph-reader-ui-test');
});
afterAll(() => deleteUserDb('ceph-reader-ui-test'));
beforeEach(async () => {
  applied = [];
  loadFullPhotoBlob.mockClear();
  await i18n.changeLanguage('en');
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c: { ...c, id: 'c1' }, photos: [], past: [], future: [], save: 'saved' });
});
afterEach(() => {
  unmount();
  useEditor.setState({ c: null, past: [], future: [], photos: [] });
  vi.restoreAllMocks();
});

describe('pick and open', () => {
  it('opens a chosen PDF, a camera photo and a case picture (the un-edited copy) with reader.open, and lists ceph pictures first', async () => {
    const orig = new Blob(['original']);
    useEditor.setState({ photos: [photo('face', 'extraoral', 0), photo('cephpic', 'ceph', 5, orig)] });
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await flush(10);
    expect($<HTMLInputElement>('[data-testid="ceph-file"]')!.accept).toBe('image/*,application/pdf');
    expect($<HTMLInputElement>('[data-testid="ceph-camera"]')!.getAttribute('capture')).toBe('environment');
    expect(text()).toContain('Choose a file');
    const picks = $$<HTMLButtonElement>('button[aria-label^="Read “"]');
    expect(picks.map((b) => b.getAttribute('aria-label'))).toEqual(['Read “cephpic.jpg”', 'Read “face.jpg”']);
    expect(picks[0].textContent).toContain('Ceph');

    click(picks[0]);
    await flush(30);
    expect(loadFullPhotoBlob).toHaveBeenCalledTimes(1);
    expect(fake.open).toHaveBeenCalledTimes(1);
    expect(fake.open.mock.calls[0][1]).toBe('cephpic.jpg');
    expect(useEditor.getState().photos).toHaveLength(2); // the case is untouched
  });

  it('reads a chosen file and a camera photo with the file name', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(pdf());
    expect(fake.open.mock.calls[0][1]).toBe('report.pdf');
    expect((fake.open.mock.calls[0][0] as Blob).type).toBe('application/pdf');
    click(button('Read another'));
    await flush(10);
    choose('ceph-camera', png());
    await flush(30);
    expect(fake.open).toHaveBeenCalledTimes(2);
    expect(fake.open.mock.calls[1][1]).toBe('report.png');
  });
});

describe('the pre-tick rule in the list', () => {
  it('ticks only a double-checked, exactly named, unflagged value into an empty field', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} current={{ fma: 28 }} />);
    await pickFile();
    expect(tick('sna')!.checked).toBe(true);
    for (const k of ['snb', 'wits', 'impa', 'fma']) expect(tick(k)!.checked, k).toBe(false);
    expect(row('fma')!.textContent).toMatch(/Replace\s.*28°.*with\s.*30°/);
    expect(button(/^Fill 1 value$/)).not.toBeNull();
  });

  it('shows the headline, a row for every wanted measurement and the not-found ones in their own list', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(text()).toContain('We found 5 of 8 values');
    for (const k of KEYS) expect(row(k), k).not.toBeNull();
    expect(row('anb')!.getAttribute('data-found')).toBe('no');
    expect(row('lafh')!.textContent).toContain('Not found');
    expect($$('[data-missing] > li')).toHaveLength(3); // anb, lafh, interincisal
    // a found row says how it was checked, a single reading says so
    expect(row('sna')!.querySelector('[data-verified="two-reads"]')!.textContent).toBe('Read twice, same result');
    expect(row('snb')!.querySelector('[data-verified="none"]')!.textContent).toBe('Single reading');
    expect(row('sna')!.querySelector('[data-level]')!.textContent).toBe('Clear read');
  });

  it('shows plain-language texts for all seven warnings', async () => {
    const flags = ['column-guess', 'equals-norm', 'ambiguous', 'inconsistent-anb', 'reread-mismatch', 'fuzzy-label', 'unit-unsure'] as const;
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5, { flags: [...flags], level: 'low' })])] });
    mount(<Host fake={fake} />);
    await pickFile();
    for (const f of flags) expect(row('sna')!.querySelector(`[data-flag="${f}"]`)!.textContent!.length, f).toBeGreaterThan(10);
    expect(row('sna')!.querySelector('[data-level]')!.textContent).toBe('Unsure, please check');
    expect(text()).not.toContain('cephReader.');
  });

  it('a fuzzy name gets its note even without the flag', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5, { labelMatch: 'fuzzy' })])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(row('sna')!.querySelector('[data-flag="fuzzy-label"]')).not.toBeNull();
  });

  it('the same value as the field has is "Already" and has nothing to tick', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5), reading('snb', 79.2)])] });
    mount(<Host fake={fake} current={{ sna: 84.5 }} />);
    await pickFile();
    expect(row('sna')!.textContent).toContain('Already');
    expect(tick('sna')).toBeNull();
    expect(button(/^Fill 1 value$/)).not.toBeNull(); // only SNB
  });
});

describe('editing in the list', () => {
  it('typing a valid value ticks the row, a comma and a unicode minus are understood, and Apply writes the typed value', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} current={{ fma: 28 }} />);
    await pickFile();
    expect(tick('snb')!.checked).toBe(false);
    typeInto(field('snb'), '80,5');
    expect(tick('snb')!.checked).toBe(true);
    typeInto(field('wits'), '−2,5');
    expect(tick('wits')!.checked).toBe(true);
    click(button(/^Fill 3 values$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 84.5, snb: 80.5, wits: -2.5 }]);
    expect($('[role="dialog"][data-state="open"]')).toBeNull();
  });

  it('the number input is left-to-right with a decimal keyboard', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(field('sna').getAttribute('inputmode')).toBe('decimal');
    expect(field('sna').getAttribute('dir')).toBe('ltr');
    expect(field('sna').value).toBe('84.5');
  });

  it('a value outside the range shows the error, is not applied and blocks the tick until it is fixed', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    typeInto(field('sna'), '200');
    expect(field('sna').getAttribute('aria-invalid')).toBe('true');
    const err = $('[role="alert"]', row('sna')!)!;
    expect(err.textContent).toBe('Enter a value between 55 and 110.');
    expect(field('sna').getAttribute('aria-describedby')).toBe(err.id);
    expect(tick('sna')!.checked).toBe(false);
    expect(button(/^Fill/)!.disabled).toBe(true);
    typeInto(field('sna'), 'abc');
    expect(field('sna').getAttribute('aria-invalid')).toBe('true');
    typeInto(field('sna'), '83');
    expect(field('sna').getAttribute('aria-invalid')).toBeNull();
    expect(tick('sna')!.checked).toBe(true);
    click(button(/^Fill 1 value$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 83 }]);
  });

  it('a row with no value in it applies nothing, and clearing a row unticks it', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    typeInto(field('sna'), '');
    expect(tick('sna')!.checked).toBe(false);
    expect(tick('sna')!.disabled).toBe(true);
    expect(button(/^Fill/)!.disabled).toBe(true);
  });

  it('typing a value into a "Not found" row fills it in', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(field('lafh').value).toBe('');
    expect(tick('lafh')!.disabled).toBe(true);
    typeInto(field('lafh'), '55');
    expect(tick('lafh')!.checked).toBe(true);
    expect(row('lafh')!.textContent).toContain('Empty now');
    click(button(/^Fill 2 values$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 84.5, lafh: 55 }]);
  });

  it('typing a different number over a field that has a value says "Replace"; typing the same one says "Already"', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} current={{ wits: 1, sna: 82 }} />);
    await pickFile();
    expect(row('wits')!.textContent).toContain('Currently');
    typeInto(field('wits'), '4');
    expect(row('wits')!.textContent).toMatch(/Replace\s.*1 mm.*with\s.*4 mm/);
    expect(tick('wits')!.checked).toBe(true);
    typeInto(field('wits'), '1');
    expect(row('wits')!.textContent).toContain('Already');
    expect(tick('wits')).toBeNull();
  });

  it('ticking a replace row overwrites the old value', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} current={{ sna: 82 }} />);
    await pickFile();
    expect(tick('sna')!.checked).toBe(false);
    click(tick('sna'));
    click(button(/^Fill 1 value$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 84.5 }]);
  });

  it('shows a calculated ANB on the ANB row when only SNA and SNB were read, and never applies it', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5), reading('snb', 79.5)], { derivedAnb: 5 })] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(text()).toContain('We found 3 of 8 values');
    expect($('[data-derived="anb"]', row('anb')!)!.textContent).toContain('5°');
    click(button(/^Fill 2 values$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 84.5, snb: 79.5 }]);
  });
});

describe('alternatives and unit', () => {
  it('offers the other possible values as buttons; tapping one puts it in the box, ticks the row and swaps the old value into the buttons', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5, { verified: 'none', alternatives: [81.5, 83] })])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(tick('sna')!.checked).toBe(false);
    const chips = $$<HTMLButtonElement>('[data-chip]', row('sna')!);
    expect(chips.map((b) => plain(b.getAttribute('aria-label')))).toEqual(['Use 81.5°', 'Use 83°']);
    click(chips[0]);
    expect(field('sna').value).toBe('81.5');
    expect(tick('sna')!.checked).toBe(true);
    expect($$<HTMLButtonElement>('[data-chip]', row('sna')!).map((b) => plain(b.getAttribute('aria-label')))).toEqual(['Use 84.5°', 'Use 83°']);
    click(button(/^Fill 1 value$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 81.5 }]);
  });

  it('unit-unsure: "This is …" moves the reading to the other measurement and can move it back', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('lafh', 62, { flags: ['unit-unsure'], altKey: 'lafhMm', unit: '%' })])] });
    mount(<Host fake={fake} />);
    await pickFile();
    const toMm = button(/^This is LAFH mm \(mm\)$/)!;
    expect(toMm).not.toBeNull();
    expect(tick('lafh')!.checked).toBe(false);
    click(toMm);
    expect(row('lafhMm')!.getAttribute('data-found')).toBe('yes');
    expect(row('lafh')!.getAttribute('data-found')).toBe('no');
    expect(field('lafhMm').value).toBe('62');
    expect(field('lafh').value).toBe('');
    expect(tick('lafhMm')!.checked).toBe(true); // a deliberate choice
    expect(button(/^This is LAFH \(%\)$/)).not.toBeNull(); // and back again
    click(button(/^Fill 1 value$/)!);
    await flush(10);
    expect(applied).toEqual([{ lafhMm: 62 }]);
  });

  it('the button is not offered when the other row already has a reading', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('lafh', 62, { flags: ['unit-unsure'], altKey: 'lafhMm' }), reading('lafhMm', 70)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(button(/^This is/)).toBeNull();
  });
});

describe('the pictures of the rows', () => {
  it('shows the strip of the row\'s own box, cut once from the right document and page, with real alt text', async () => {
    const raster = fakeRaster();
    const fake = fakeReader({ docs: [fakeDoc('image', raster)], parses: [parseOf([reading('sna', 84.5, { box: ROW_BOX, docId: 0, page: 0 })])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click($('[data-testid="ceph-read-all"]'));
    await flush(30);
    const img = $<HTMLImageElement>('img', row('sna')!)!;
    expect(img.alt).toBe('Part of the report where SNA · SNA — maxilla to cranial base was read');
    expect(img.className).toContain('max-h-14');
    // the crop step cut one preview of the whole picture; the row cut its own strip, 480 wide at most
    const calls = raster.strip.mock.calls.map((c) => c as unknown as [{ x: number; y: number; w: number; h: number }, number]);
    expect(calls.filter(([, w]) => w === 480)).toEqual([[ROW_BOX, 480]]);
    expect(calls.filter(([, w]) => w === 1200)).toHaveLength(1);
  });

  it('PDF text rows have no picture: the row\'s text is shown instead', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5, { source: 'SNA  82.0  84.5  2.5', box: ROW_BOX })])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect($('img', row('sna')!)).toBeNull();
    const src = $('[data-source]', row('sna')!)!;
    expect(src.textContent).toBe('Read from: SNA  82.0  84.5  2.5');
    expect(src.getAttribute('dir')).toBe('ltr');
  });

  it('falls back to the text when the strip cannot be made', async () => {
    const raster = fakeRaster(800, 600, true);
    const fake = fakeReader({ docs: [fakeDoc('image', raster)], parses: [parseOf([reading('sna', 84.5, { source: 'SNA 84.5', box: ROW_BOX })])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click($('[data-testid="ceph-read-all"]'));
    await flush(30);
    expect($('img', row('sna')!)).toBeNull();
    expect($('[data-source]', row('sna')!)!.textContent).toContain('SNA 84.5');
    expect(row('sna')).not.toBeNull();
  });

  it('uses the document the reading came from', async () => {
    const r0 = fakeRaster();
    const r1 = fakeRaster();
    const fake = fakeReader({
      docs: [fakeDoc('image', r0), fakeDoc('image', r1)],
      parses: [parseOf([reading('sna', 84.5, { box: ROW_BOX })]), parseOf([reading('snb', 79.2, { box: { ...ROW_BOX, y: 99 } })])],
    });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click($('[data-testid="ceph-read-all"]'));
    await flush(30);
    click(button('Read another'));
    await flush(10);
    await pickFile(png());
    click($('[data-testid="ceph-read-all"]'));
    await flush(30);
    const strip = (r: typeof r0) => r.strip.mock.calls.map((c) => c as unknown as [{ y: number }, number]).filter(([, w]) => w === 480);
    expect(strip(r0)).toEqual([[ROW_BOX, 480]]);
    expect(strip(r1)).toEqual([[{ ...ROW_BOX, y: 99 }, 480]]);
  });
});

describe('the crop step', () => {
  it('goes through a survey first and starts on the table the survey found (padded), then reads only that area', async () => {
    const fake = fakeReader({ survey: { box: { x: 100, y: 100, w: 400, h: 300 }, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    expect(fake.survey).toHaveBeenCalledTimes(1);
    expect(fake.read).not.toHaveBeenCalled();
    expect(text()).toContain('Choose the area to read');
    // padded by 4%: x 84, y 88, w 432, h 324 of an 800 x 600 picture
    expect(frame().style.left).toBe('10.5%');
    expect(frame().style.top).toBe(`${(88 / 600) * 100}%`);
    expect(frame().style.width).toBe('54%');
    click($('[data-testid="ceph-read-area"]'));
    await flush(30);
    expect(fake.read).toHaveBeenCalledTimes(1);
    expect(fake.read.mock.calls[0][1].rect).toEqual({ x: 84, y: 88, w: 432, h: 324 });
    expect(text()).toContain('We found 1 of 8 values');
  });

  it('starts on the whole picture when no table was found, and "Read the whole picture" reads all of it in one tap', async () => {
    const fake = fakeReader({ survey: { box: null, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    expect(frame().style.left).toBe('0%');
    expect(frame().style.width).toBe('100%');
    expect($$('[data-handle]')).toHaveLength(8);
    click(button('Read the whole picture'));
    await flush(30);
    expect(fake.read.mock.calls[0][1].rect).toEqual({ x: 0, y: 0, w: 800, h: 600 });
  });

  it('even with a table found, "Read the whole picture" reads the whole picture', async () => {
    const fake = fakeReader({ survey: { box: { x: 100, y: 100, w: 200, h: 100 }, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click(button('Read the whole picture'));
    await flush(30);
    expect(fake.read.mock.calls[0][1].rect).toEqual({ x: 0, y: 0, w: 800, h: 600 });
  });

  it('the frame moves with the arrow keys and resizes with Shift + arrow; a handle moves with an arrow', async () => {
    const fake = fakeReader({ survey: { box: { x: 100, y: 100, w: 400, h: 300 }, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    arrow(frame(), 'ArrowRight');
    expect(frame().style.left).toBe(`${(92 / 800) * 100}%`);
    arrow(frame(), 'ArrowRight', true);
    expect(frame().style.width).toBe(`${(440 / 800) * 100}%`);
    const west = $<HTMLElement>('[data-handle="w"]')!;
    arrow(west, 'ArrowLeft');
    expect(frame().style.left).toBe(`${(84 / 800) * 100}%`);
    expect(west.getAttribute('aria-label')).toBe('Resize the area: left edge');
    click(button('Read this area'));
    await flush(30);
    expect(fake.read.mock.calls[0][1].rect).toEqual({ x: 84, y: 88, w: 448, h: 324 });
  });

  it('dragging a handle with the pointer resizes the frame in picture pixels', async () => {
    const fake = fakeReader({ survey: { box: null, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    // the 800 x 600 picture is shown at half size
    $('[data-crop-picture]')!.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20, toJSON: () => ({}) });
    const se = $<HTMLElement>('[data-handle="se"]')!;
    pointer(se, 'pointerdown', 410, 320);
    pointer(se, 'pointermove', 310, 270); // 100 px left and 50 px up on screen = 200 x 100 picture pixels
    pointer(se, 'pointerup', 310, 270);
    pointer(se, 'pointermove', 100, 100); // no longer dragging
    expect(frame().style.width).toBe('75%');
    expect(frame().style.height).toBe(`${(500 / 600) * 100}%`);
    // the frame itself drags too, and stays inside the picture
    pointer(frame(), 'pointerdown', 100, 100);
    pointer(frame(), 'pointermove', 9999, 9999);
    pointer(frame(), 'pointerup', 9999, 9999);
    expect(frame().style.left).toBe('25%');
    expect(frame().style.top).toBe(`${(100 / 600) * 100}%`);
  });

  it('shows the picture, laid out left-to-right also in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const fake = fakeReader({ survey: { box: null, skew: 0 }, parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    await flush(10);
    expect($('[data-crop-picture]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-crop-picture] img')).not.toBeNull();
    expect(text()).toContain('اختر المنطقة المراد قراءتها');
    expect(button('قراءة الصورة كاملة')).not.toBeNull();
  });

  it('Back from the crop step frees the picture and returns to the picker', async () => {
    const fake = fakeReader({ survey: { box: null, skew: 0 } });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click(button('Back'));
    await flush(10);
    expect(text()).toContain('Choose a file');
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]);
  });
});

describe('PDF and text sources', () => {
  it('go straight to reading without a survey or a crop step', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect(fake.survey).not.toHaveBeenCalled();
    expect($('[data-crop]')).toBeNull();
    expect(fake.read).toHaveBeenCalledTimes(1);
    expect(fake.read.mock.calls[0][1].rect).toBeUndefined();
    expect(text()).toContain('We found 1 of 8 values');
  });
});

describe('while it works', () => {
  it('shows a plain sentence and the step number, and Cancel aborts the read and returns to the picker', async () => {
    let signal: AbortSignal | undefined;
    const fake = fakeReader({
      docs: [fakeDoc('pdf')],
      read: (_d, o?: CephReadOptions) =>
        new Promise<CephParse>((_res, rej) => {
          signal = o?.signal;
          o?.onProgress?.({ step: 'second', pass: 2, total: 4 });
          o?.signal?.addEventListener('abort', () => rej(new CephReadCancelled()));
        }),
    });
    mount(<Host fake={fake} />);
    await pickFile();
    expect($('[role="status"]')!.textContent).toContain('Checking each value a second time');
    expect($('[role="status"]')!.textContent).toContain('Step 2 of 4');
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(30);
    expect(signal!.aborted).toBe(true);
    expect(text()).toContain('Choose a file');
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]); // the opened file is freed
    expect(applied).toEqual([]);
  });

  it('Cancel while the file is still opening frees it when it arrives', async () => {
    let resolve!: (d: ReturnType<typeof fakeDoc>) => void;
    const doc = fakeDoc('pdf');
    const fake = fakeReader({ open: () => new Promise((r) => { resolve = r; }) });
    mount(<Host fake={fake} />);
    await pickFile();
    expect($('[role="status"]')!.textContent).toContain('Opening the file');
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(10);
    await act(async () => resolve(doc));
    expect(fake.close).toHaveBeenCalledWith(doc);
    expect(fake.read).not.toHaveBeenCalled();
    expect(text()).toContain('Choose a file');
  });
});

describe('problems', () => {
  const failing = (e: unknown, kind: 'pdf' | 'image' = 'pdf') =>
    fakeReader({ docs: [fakeDoc(kind)], survey: { box: null, skew: 0 }, read: async () => { throw e; } });

  it('first use without a connection says so, in words, and Try again reads again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = failing(new EngineError('load-failed'));
    mount(<Host fake={fake} />);
    await pickFile();
    expect($('[role="alert"]')!.textContent).toContain('needs an internet connection the first time');
    click(button('Try again'));
    await flush(30);
    expect(fake.read).toHaveBeenCalledTimes(2);
    expect($('[role="alert"]')).not.toBeNull();
  });

  it('recognises an offline error by its message too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(<Host fake={failing(new Error('Failed to fetch'))} />);
    await pickFile();
    expect($('[role="alert"]')!.textContent).toContain('internet connection');
  });

  it('a timeout has its own text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(<Host fake={failing(new EngineError('timeout'))} />);
    await pickFile();
    expect($('[role="alert"]')!.textContent).toContain('took too long');
  });

  it('anything else is a generic, friendly text, and "Choose another file" returns to the picker', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(<Host fake={failing(new Error('boom'))} />);
    await pickFile();
    expect($('[role="alert"]')!.textContent).toContain('Could not read this file');
    click(button('Choose another file'));
    await flush(10);
    expect(text()).toContain('Choose a file');
  });

  it('a PDF that cannot be opened has its own text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeReader({ open: async () => { throw new Error('Invalid PDF structure'); } });
    mount(<Host fake={fake} />);
    await pickFile(pdf());
    expect($('[role="alert"]')!.textContent).toContain('This PDF could not be opened');
    click(button('Try again'));
    await flush(10);
    expect(text()).toContain('Choose a file');
  });

  it('after a failed read of a picture, Try again goes back to the crop step with the same picture', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = failing(new EngineError('timeout'), 'image');
    mount(<Host fake={fake} />);
    await pickFile(png());
    click(button('Read the whole picture'));
    await flush(30);
    expect($('[role="alert"]')!.textContent).toContain('took too long');
    click(button('Try again'));
    await flush(10);
    expect($('[data-crop]')).not.toBeNull();
    expect(fake.open).toHaveBeenCalledTimes(1);
  });

  it('an error while completing a restored photo uses the drive message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    loadFullPhotoBlob.mockRejectedValueOnce(new FullPhotosError('offline'));
    useEditor.setState({ photos: [photo('cephpic', 'ceph', 0)] });
    mount(<Host fake={fakeReader()} />);
    await flush(10);
    click($('button[aria-label^="Read “"]'));
    await flush(30);
    expect($('[role="alert"]')!.textContent).not.toContain('Could not read this file');
    expect($('[role="alert"]')!.textContent).not.toContain('cephReader.');
  });

  it('no table found is a calm empty state with tips, not an error', async () => {
    const fake = fakeReader({ docs: [fakeDoc('image')], survey: { box: null, skew: 0 }, parses: [parseOf([])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click(button('Read the whole picture'));
    await flush(30);
    expect($('[role="alert"]')).toBeNull();
    expect($('[data-empty]')!.textContent).toContain('No table of values found');
    expect($('[data-empty]')!.textContent).toContain('sharper, larger picture');
    expect($('[data-empty]')!.textContent).toContain('Read the whole picture');
    expect(button(/^Fill/)).toBeNull();
    click(button('Choose the area again'));
    await flush(10);
    expect($('[data-crop]')).not.toBeNull();
  });

  it('no table found in a PDF offers no area to choose again', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([])] });
    mount(<Host fake={fake} />);
    await pickFile();
    expect($('[data-empty]')).not.toBeNull();
    expect(button('Choose the area again')).toBeNull();
    click(button('Choose another file'));
    await flush(10);
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]);
  });
});

describe('Read another', () => {
  it('keeps what was found and what the dentist typed, passes it as `previous`, merges the new reading and follows the pre-tick rule for new rows only', async () => {
    const first = parseOf([reading('sna', 84.5), reading('snb', 79.2, { verified: 'none' })]);
    const second = parseOf([reading('sna', 84.5), reading('wits', 3.1), reading('impa', 97, { verified: 'none' })]);
    const fake = fakeReader({ docs: [fakeDoc('pdf'), fakeDoc('pdf')], parses: [first, second] });
    mount(<Host fake={fake} />);
    await pickFile();
    typeInto(field('snb'), '80'); // an edit: stays
    click(tick('sna')); // un-tick a pre-ticked row: stays unticked
    expect(tick('sna')!.checked).toBe(false);
    click(button('Read another'));
    await flush(10);
    expect(text()).toContain('Choose a file');
    expect(button('Back to the values')).not.toBeNull();
    await pickFile(pdf());
    expect(fake.read).toHaveBeenCalledTimes(2);
    expect(fake.read.mock.calls[1][1].previous).toMatchObject({ found: 2, readings: [{ key: 'sna', docId: 0 }, { key: 'snb', docId: 0 }] });
    expect(text()).toContain('We found 4 of 8 values');
    expect(field('snb').value).toBe('80');
    expect(tick('snb')!.checked).toBe(true);
    expect(tick('sna')!.checked).toBe(false); // the earlier choice stays
    expect(tick('wits')!.checked).toBe(true); // new and double-checked
    expect(tick('impa')!.checked).toBe(false); // new but a single reading
    // both documents stay open for the strips until the dialog closes
    expect(fake.close).not.toHaveBeenCalled();
    click(button(/^Fill 2 values$/)!);
    await flush(10);
    expect(applied).toEqual([{ snb: 80, wits: 3.1 }]);
  });

  it('"Back to the values" returns to the list without reading', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)])] });
    mount(<Host fake={fake} />);
    await pickFile();
    click(button('Read another'));
    await flush(10);
    click(button('Back to the values'));
    await flush(10);
    expect(text()).toContain('We found 1 of 8 values');
    expect(tick('sna')!.checked).toBe(true);
    expect(fake.read).toHaveBeenCalledTimes(1);
  });

  it('a read that finds nothing new leaves the list as it was and says so', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf'), fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5)]), parseOf([])] });
    mount(<Host fake={fake} />);
    await pickFile();
    click(button('Read another'));
    await flush(10);
    await pickFile();
    expect($('[data-notice="nothing-new"]')).not.toBeNull();
    expect(text()).toContain('We found 1 of 8 values');
    expect(fake.close).toHaveBeenCalledWith(fake.opened[1]); // the file that added nothing is freed at once
  });
});

describe('Apply, closing and language', () => {
  it('Apply gives onApply the ticked, valid values (edited ones included) and closes the dialog', async () => {
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} current={{ fma: 28 }} />);
    await pickFile();
    click(tick('snb'));
    typeInto(field('impa'), '95');
    click(button(/^Fill 3 values$/)!);
    await flush(10);
    expect(applied).toEqual([{ sna: 84.5, snb: 79.2, impa: 95 }]);
    expect($('[role="dialog"][data-state="open"]')).toBeNull();
  });

  it('counts ceph_read once when Fill is pressed (feature and specialty only), and nothing before that', async () => {
    track.mockClear();
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [RULE_PARSE()] });
    mount(<Host fake={fake} current={{ fma: 28 }} />);
    await pickFile();
    expect(track).not.toHaveBeenCalled();
    click(button(/^Fill /)!);
    await flush(10);
    expect(track.mock.calls).toEqual([['ceph_read', 'ortho']]);
  });

  it('closing the dialog frees every opened document and its strips; reopening starts from the picker', async () => {
    const r0 = fakeRaster();
    const fake = fakeReader({ docs: [fakeDoc('image', r0), fakeDoc('pdf')], survey: { box: null, skew: 0 }, parses: [parseOf([reading('sna', 84.5)]), parseOf([reading('snb', 79.2)])] });
    mount(<Host fake={fake} />);
    await pickFile(png());
    click(button('Read the whole picture'));
    await flush(30);
    click(button('Read another'));
    await flush(10);
    await pickFile();
    expect(fake.close).not.toHaveBeenCalled();
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(10);
    expect(fake.close).toHaveBeenCalledTimes(2);
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]);
    expect(fake.close).toHaveBeenCalledWith(fake.opened[1]);
    click($('[data-testid="reopen"]'));
    await flush(10);
    expect(text()).toContain('Choose a file');
    expect(text()).not.toContain('We found');
  });

  it('unmounting while a file is open frees it', async () => {
    const fake = fakeReader({ docs: [fakeDoc('image')], survey: { box: null, skew: 0 } });
    mount(<Host fake={fake} />);
    await pickFile(png());
    unmount();
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]);
  });

  it('Arabic: translated, numbers stay left-to-right, plain texts for every state', async () => {
    await i18n.changeLanguage('ar');
    const fake = fakeReader({ docs: [fakeDoc('pdf')], parses: [parseOf([reading('sna', 84.5, { flags: ['unit-unsure'], altKey: 'lafhMm' }), reading('lafh', 55)])] });
    mount(<Host fake={fake} current={{ lafh: 50 }} />);
    await flush(10);
    expect(text()).toContain('قراءة القيم من تتبّع');
    await pickFile();
    expect(text()).toContain('وجدنا قيمتين من 8');
    expect(field('sna').getAttribute('dir')).toBe('ltr');
    expect($('[data-reading="sna"] [data-verified]')!.textContent).toBe('قُرئت مرتين بالنتيجة نفسها');
    expect(row('lafh')!.textContent).toMatch(/استبدال/);
    expect(row('snb')!.textContent).toContain('غير موجودة');
    expect(text()).not.toContain('cephReader.');
  });
});
