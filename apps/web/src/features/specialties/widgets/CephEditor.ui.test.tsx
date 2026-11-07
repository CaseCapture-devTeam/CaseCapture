import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { PhotoRecord } from '@/domain/types';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { CephReadCancelled } from '@/features/photos/cephRead';
import type { CephParse } from '@/features/photos/cephParse';
import type { CephReadOptions, CephReader } from '@/features/photos/ceph/types';
import { CephEditor } from './CephEditor';
import { parseWidgetData, type WidgetData } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { fakeDoc, fakeReader, parseOf, reading } from './cephRead/testkit';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), loadFullPhotoBlob: vi.fn(async (_id: string, p: { blob: Blob }) => p.blob) }));
vi.mock('./cephPhotos', () => ({ loadFullPhotoBlob: mocks.loadFullPhotoBlob }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

let latest: WidgetData | undefined;
let changes = 0;

function Harness({ reader, initial }: { reader: Partial<CephReader>; initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parseWidgetData(CEPH_SCHEMA, v);
  return (
    <CephEditor
      value={v}
      onChange={(n) => {
        changes++;
        setV(n);
      }}
      specialty="ortho"
      reader={reader}
    />
  );
}

/** What a report of the five usual values reads as (double-checked: a PDF with a text layer). */
const REPORT = () =>
  parseOf([reading('sna', 84.5), reading('snb', 79.2), reading('anb', 5.3), reading('impa', 97), reading('interincisal', 118)]);

/** A reader that returns `parse` for a PDF. */
const pdfReader = (parse: CephParse = REPORT()) => fakeReader({ docs: [fakeDoc('pdf')], parses: [parse] });

const photo = (id: string, category: string, order: number): PhotoRecord => ({
  id, caseId: 'c1', name: `${id}.jpg`, category, order, cover: false, w: 100, h: 100,
  blob: new Blob([id]), thumb: new Blob([id]), mime: 'image/jpeg', createdAt: 1,
});

const file = () => new File(['%PDF'], 'report.pdf', { type: 'application/pdf' });
const choose = (img: File) => {
  const input = $<HTMLInputElement>('[data-testid="ceph-file"]')!;
  Object.defineProperty(input, 'files', { value: [img], configurable: true });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};
const openDialog = async () => {
  click(button(/Read values from a tracing/i));
  await flush(30);
};
const row = (key: string) => $<HTMLElement>(`[data-reading="${key}"]`);
const box = (key: string) => $<HTMLInputElement>('input[type="checkbox"]', row(key)!);
const text = () => document.body.textContent ?? '';

beforeAll(async () => {
  setupDom();
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => undefined;
  await openUserDb('ceph-ui-test');
});
afterAll(() => deleteUserDb('ceph-ui-test'));
beforeEach(async () => {
  latest = undefined;
  changes = 0;
  mocks.toast.mockClear();
  await i18n.changeLanguage('en');
  const c = blankCase(getSpecialty('ortho'));
  useEditor.setState({ c: { ...c, id: 'c1' }, photos: [], past: [], future: [], save: 'saved' });
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [], photos: [] });
});

describe('Read values from a tracing', () => {
  it('shows the action above the normal ceph form', () => {
    mount(<Harness reader={pdfReader().reader} />);
    expect(button(/Read values from a tracing/i)).not.toBeNull();
    expect(text()).toContain('Skeletal (antero-posterior)'); // the normal form is still there
  });

  it('reads a chosen file, lists what it found and what it did not, and fills the ticked values in one update with an Undo toast', async () => {
    const fake = pdfReader();
    mount(<Harness reader={fake.reader} />);
    await openDialog();
    expect(text()).toContain('This case has no pictures yet');
    choose(file());
    await flush(30);
    expect(fake.read).toHaveBeenCalledTimes(1);
    expect(text()).toContain('We found 5 of 22 values');
    // the ones the report did not hold have a row of their own, ready to be typed into
    expect($$('[data-missing] > li').map((li) => li.getAttribute('data-reading'))).toContain('wits');
    expect($$('[data-missing] > li').map((li) => li.getAttribute('data-reading'))).toContain('fma');
    for (const k of ['sna', 'snb', 'anb', 'impa', 'interincisal']) expect(box(k)!.checked).toBe(true);
    click(box('snb'));
    const apply = button(/^Fill 4 values$/)!;
    expect(apply).not.toBeNull();
    click(apply);
    await flush(30);
    expect(latest).toMatchObject({ sna: 84.5, anb: 5.3, impa: 97, interincisal: 118 });
    expect(latest!.snb).toBeUndefined();
    expect(changes).toBe(1); // one update = one undo step
    expect($('[role="dialog"][data-state="open"]')).toBeNull();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0]).toBe('Filled 4 values from the tracing.');
    const undo = vi.fn();
    useEditor.setState({ undo });
    const opts = mocks.toast.mock.calls[0][1] as { tone: string; action: { label: string; run: () => void } };
    expect(opts.tone).toBe('ok');
    expect(opts.action.label).toBe('Undo');
    opts.action.run();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('a field that already has a different value is "replace A with B" and not pre-ticked; the same value is left alone', async () => {
    mount(<Harness reader={pdfReader().reader} initial={{ formatVersion: 1, sna: 82, snb: 79.2 }} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(row('sna')!.textContent).toMatch(/Replace\s.*82°.*with\s.*84\.5°/);
    expect(box('sna')!.checked).toBe(false);
    expect(row('snb')!.textContent).toContain('Already');
    expect(box('snb')).toBeNull(); // nothing to tick
    expect(box('impa')!.checked).toBe(true);
    // apply without touching the replace checkbox: SNA stays 82
    click(button(/^Fill 3 values$/)!);
    await flush(30);
    expect(latest).toMatchObject({ sna: 82, snb: 79.2, impa: 97 });
  });

  it('ticking a replace row overwrites the old value', async () => {
    mount(<Harness reader={pdfReader().reader} initial={{ formatVersion: 1, sna: 82 }} />);
    await openDialog();
    choose(file());
    await flush(30);
    click(box('sna'));
    click(button(/^Fill 5 values$/)!);
    await flush(30);
    expect(latest!.sna).toBe(84.5);
  });

  it('an unsure reading is shown with a warning and is not pre-ticked', async () => {
    const parse = parseOf([reading('interincisal', 118, { level: 'low', flags: ['ambiguous'], verified: 'none' }), reading('sna', 84.5)]);
    mount(<Harness reader={pdfReader(parse).reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(row('interincisal')!.textContent).toContain('Unsure');
    expect(box('interincisal')!.checked).toBe(false);
    expect(box('sna')!.checked).toBe(true);
  });

  it('a value the dentist corrects in the list is filled in as typed', async () => {
    mount(<Harness reader={pdfReader().reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    typeInto($<HTMLInputElement>('input[inputmode="decimal"]', row('sna')!), '83,5');
    typeInto($<HTMLInputElement>('input[inputmode="decimal"]', row('wits')!), '1');
    click(button(/^Fill 6 values$/)!);
    await flush(30);
    expect(latest).toMatchObject({ sna: 83.5, wits: 1, snb: 79.2 });
    expect(changes).toBe(1);
  });

  it('shows a calculated ANB when only SNA and SNB were read', async () => {
    const parse = parseOf([reading('sna', 84.5), reading('snb', 79.5)], { derivedAnb: 5 });
    mount(<Harness reader={pdfReader(parse).reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(text()).toContain('We found 3 of 22 values');
    expect($('[data-derived="anb"]')!.textContent).toContain('5°');
    click(button(/^Fill 2 values$/)!);
    await flush(30);
    expect(latest!.anb).toBeUndefined(); // the widget calculates it itself
  });

  it('nothing found: a calm empty state with tips and no Apply', async () => {
    mount(<Harness reader={pdfReader(parseOf([])).reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(text()).toContain('No table of values found');
    expect(text()).toContain('sharper, larger picture');
    expect($('[role="alert"]')).toBeNull();
    expect(button(/^Fill/)).toBeNull();
  });

  it('a failure shows an error and "Choose another file" returns to the picker', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = fakeReader({ docs: [fakeDoc('pdf')], read: async () => Promise.reject(new Error('Failed to fetch')) });
    mount(<Harness reader={fake.reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect($('[role="alert"]')!.textContent).toContain('needs an internet connection');
    click(button('Choose another file'));
    await flush(10);
    expect(text()).toContain('Choose a file');
    err.mockRestore();
  });

  it('shows progress while reading and Cancel stops it', async () => {
    let signal: AbortSignal | undefined;
    const fake = fakeReader({
      docs: [fakeDoc('pdf')],
      read: (_d, o?: CephReadOptions) =>
        new Promise<CephParse>((_res, rej) => {
          signal = o?.signal;
          o?.onProgress?.({ step: 'table', pass: 2, total: 4 });
          o?.signal?.addEventListener('abort', () => rej(new CephReadCancelled()));
        }),
    });
    mount(<Harness reader={fake.reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect($('[role="status"]')!.textContent).toContain('Step 2 of 4');
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(30);
    expect(signal!.aborted).toBe(true);
    expect(text()).toContain('Choose a file');
    expect(changes).toBe(0);
  });

  it('lists the case photos with ceph pictures first and reads the one tapped (not saved anywhere)', async () => {
    useEditor.setState({ photos: [photo('face', 'extraoral', 0), photo('cephpic', 'ceph', 5)] });
    const fake = pdfReader();
    mount(<Harness reader={fake.reader} />);
    await openDialog();
    const picks = $$<HTMLButtonElement>('button[aria-label^="Read “"]');
    expect(picks.map((b) => b.getAttribute('aria-label'))).toEqual(['Read “cephpic.jpg”', 'Read “face.jpg”']);
    expect(picks[0].textContent).toContain('Ceph');
    click(picks[0]);
    await flush(30);
    expect(fake.open).toHaveBeenCalledTimes(1);
    expect(await (fake.open.mock.calls[0][0] as Blob).text()).toBe('cephpic');
    expect(useEditor.getState().photos).toHaveLength(2); // the case's photos are untouched
  });

  it('closing the dialog frees the opened file', async () => {
    const fake = pdfReader();
    mount(<Harness reader={fake.reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(10);
    expect(fake.close).toHaveBeenCalledWith(fake.opened[0]);
  });

  it('Arabic: translated, numbers stay left-to-right', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness reader={pdfReader().reader} />);
    click(button(/قراءة القيم من تتبّع/));
    await flush(30);
    choose(file());
    await flush(30);
    expect(text()).toContain('وجدنا 5 قيم من 22');
    const value = $<HTMLInputElement>('[data-reading="sna"] input[inputmode="decimal"]')!;
    expect(value.value).toBe('84.5');
    expect(value.getAttribute('dir')).toBe('ltr');
    await i18n.changeLanguage('en');
  });

  it('typing into a field still works next to the reader', () => {
    mount(<Harness reader={pdfReader(parseOf([])).reader} />);
    const sna = $$<HTMLLabelElement>('label').find((l) => /^SNA/.test(l.textContent ?? ''))!;
    typeInto(document.getElementById(sna.htmlFor) as HTMLInputElement, '83');
    expect(latest!.sna).toBe(83);
  });
});

describe('Read values from a tracing: the other analyses', () => {
  const MCNAMARA = () => parseOf([reading('sna', 84.5), reading('coA', 93), reading('coGn', 121), reading('saddle', 125)]);

  it('counts the measurements of the analyses in use, reads the others too, and switches their analysis on when they are filled', async () => {
    mount(<Harness reader={pdfReader(MCNAMARA()).reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    // 22 measurements in the analyses in use plus the 3 the report held from analyses that are off
    expect(text()).toContain('We found 4 of 25 values');
    expect(row('coA')).not.toBeNull();
    expect(row('saddle')).not.toBeNull();
    click(button(/^Fill 4 values/)!);
    await flush(30);
    expect(latest).toMatchObject({ sna: 84.5, coA: 93, coGn: 121, saddle: 125 });
    // McNamara and Jarabak are switched on so the filled values are not hidden
    expect(latest!._sets).toEqual(['steiner', 'tweed', 'extras', 'mcnamara', 'jarabak']);
    expect(text()).toContain('Effective maxillary length');
  });

  it('a value of an analysis already in use does not touch the chosen analyses', async () => {
    mount(<Harness reader={pdfReader().reader} />);
    await openDialog();
    choose(file());
    await flush(30);
    click(button(/^Fill 5 values/)!);
    await flush(30);
    expect(latest!._sets).toBeUndefined();
  });
});
