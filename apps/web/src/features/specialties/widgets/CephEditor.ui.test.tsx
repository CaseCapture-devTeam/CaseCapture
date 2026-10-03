import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import type { PhotoRecord } from '@/domain/types';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { CephReadCancelled } from '@/features/photos/cephRead';
import { parseCeph, type CephParse } from '@/features/photos/cephParse';
import { CephEditor } from './CephEditor';
import { parseWidgetData, type WidgetData } from './schema';
import { CEPH_SCHEMA } from './schemas';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';

vi.mock('./cephPhotos', () => ({ loadFullPhotoBlob: vi.fn(async (_id: string, p: PhotoRecord) => p.blob) }));

let latest: WidgetData | undefined;
let changes = 0;

function Harness({ read, initial }: { read: (b: Blob, o?: { signal?: AbortSignal }) => Promise<CephParse>; initial?: unknown }) {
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
      read={read}
    />
  );
}

const REPORT = `Measurement  Norm  Value  Diff
SNA  82.0  84.5  2.5
SNB  80.0  79.2  -0.8
ANB  2.0  5.3  3.3
IMPA 90.0  97.0  7.0
Interincisal 131.0 118.0 -13.0`;

const photo = (id: string, category: string, order: number): PhotoRecord => ({
  id, caseId: 'c1', name: `${id}.jpg`, category, order, cover: false, w: 100, h: 100,
  blob: new Blob([id]), thumb: new Blob([id]), mime: 'image/jpeg', createdAt: 1,
});

const file = () => new File(['png'], 'report.png', { type: 'image/png' });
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
    mount(<Harness read={async () => parseCeph('')} />);
    expect(button(/Read values from a tracing/i)).not.toBeNull();
    expect(text()).toContain('Skeletal (antero-posterior)'); // the normal form is still there
  });

  it('reads a chosen picture, lists what it found and what it did not, and fills the ticked values', async () => {
    const read = vi.fn(async () => parseCeph(REPORT));
    mount(<Harness read={read} />);
    await openDialog();
    expect(text()).toContain('This case has no pictures yet');
    choose(file());
    await flush(30);
    expect(read).toHaveBeenCalledTimes(1);
    expect(text()).toContain('We found 5 of 20 values');
    expect(text()).toMatch(/Not found: .*Wits.*FMA/);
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
  });

  it('a field that already has a different value is "replace A with B" and not pre-ticked; the same value is left alone', async () => {
    const read = async () => parseCeph(REPORT);
    mount(<Harness read={read} initial={{ formatVersion: 1, sna: 82, snb: 79.2 }} />);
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
    // and again, this time replacing
  });

  it('ticking a replace row overwrites the old value', async () => {
    mount(<Harness read={async () => parseCeph(REPORT)} initial={{ formatVersion: 1, sna: 82 }} />);
    await openDialog();
    choose(file());
    await flush(30);
    click(box('sna'));
    click(button(/^Fill 5 values$/)!);
    await flush(30);
    expect(latest!.sna).toBe(84.5);
  });

  it('an unsure reading is shown with a warning and is not pre-ticked', async () => {
    mount(<Harness read={async () => parseCeph('Interincisal 118 121\nSNA 84.5')} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(row('interincisal')!.textContent).toContain('Unsure');
    expect(box('interincisal')!.checked).toBe(false);
    expect(box('sna')!.checked).toBe(true);
  });

  it('shows a calculated ANB when only SNA and SNB were read', async () => {
    mount(<Harness read={async () => parseCeph('SNA 84.5\nSNB 79.5')} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(text()).toContain('We found 3 of 20 values');
    expect($('[data-derived="anb"]')!.textContent).toContain('5°');
    click(button(/^Fill 2 values$/)!);
    await flush(30);
    expect(latest!.anb).toBeUndefined(); // the widget calculates it itself
  });

  it('nothing found: says so and offers no Apply', async () => {
    mount(<Harness read={async () => parseCeph('Patient: Ahmed')} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect(text()).toContain('We found 0 of 20 values');
    expect(text()).toContain('No values found');
    expect(button(/^Fill/)!.disabled).toBe(true);
  });

  it('a failure shows an error and "Try again" returns to the picker', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(<Harness read={async () => Promise.reject(new Error('Failed to fetch'))} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect($('[role="alert"]')!.textContent).toContain('needs internet');
    click(button('Try again'));
    await flush(10);
    expect(text()).toContain('Choose an image');
    err.mockRestore();
  });

  it('shows progress while reading and Cancel stops it', async () => {
    let signal: AbortSignal | undefined;
    const read = vi.fn(
      (_b: Blob, o?: { signal?: AbortSignal; onProgress?: (p: { pass: number; total: number }) => void }) =>
        new Promise<CephParse>((_res, rej) => {
          signal = o?.signal;
          o?.onProgress?.({ pass: 2, total: 4 });
          o?.signal?.addEventListener('abort', () => rej(new CephReadCancelled()));
        }),
    );
    mount(<Harness read={read} />);
    await openDialog();
    choose(file());
    await flush(30);
    expect($('[role="status"]')!.textContent).toContain('step 2 of 4');
    click($$<HTMLButtonElement>('button').find((b) => b.textContent === 'Cancel')!);
    await flush(30);
    expect(signal!.aborted).toBe(true);
    expect(text()).toContain('Choose an image');
    expect(changes).toBe(0);
  });

  it('lists the case photos with ceph pictures first and reads the one tapped (not saved anywhere)', async () => {
    useEditor.setState({ photos: [photo('face', 'extraoral', 0), photo('cephpic', 'ceph', 5)] });
    const read = vi.fn(async (_b: Blob) => parseCeph(REPORT));
    mount(<Harness read={read} />);
    await openDialog();
    const picks = $$<HTMLButtonElement>('button[aria-label^="Read “"]');
    expect(picks.map((b) => b.getAttribute('aria-label'))).toEqual(['Read “cephpic.jpg”', 'Read “face.jpg”']);
    expect(picks[0].textContent).toContain('Ceph');
    click(picks[0]);
    await flush(30);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await (read.mock.calls[0][0] as Blob).text()).toBe('cephpic');
    expect(useEditor.getState().photos).toHaveLength(2); // the case's photos are untouched
  });

  it('Arabic: translated, numbers stay left-to-right', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness read={async () => parseCeph(REPORT)} />);
    click(button(/قراءة القيم من تتبّع/));
    await flush(30);
    choose(file());
    await flush(30);
    expect(text()).toContain('وجدنا 5 قيم من 20');
    const value = $('[data-reading="sna"] [dir="ltr"]')!;
    expect(value.textContent).toContain('84.5');
    await i18n.changeLanguage('en');
  });

  it('typing into a field still works next to the reader', () => {
    mount(<Harness read={async () => parseCeph('')} />);
    const sna = $$<HTMLLabelElement>('label').find((l) => /^SNA/.test(l.textContent ?? ''))!;
    typeInto(document.getElementById(sna.htmlFor) as HTMLInputElement, '83');
    expect(latest!.sna).toBe(83);
  });
});

describe('Read values from a tracing: the other analyses', () => {
  const MCNAMARA = `Measurement  Norm  Value  Diff
SNA  82.0  84.5  2.5
Co-A  99.8  93.0  -6.8
Co-Gn  134.3  121.0  -13.3
Saddle angle 123.0 125.0 2.0`;

  it('counts the measurements of the analyses in use, reads the others too, and switches their analysis on when they are filled', async () => {
    const read = vi.fn(async () => parseCeph(MCNAMARA));
    mount(<Harness read={read} />);
    await openDialog();
    choose(file());
    await flush(30);
    // 20 measurements in the analyses in use plus the 3 the report held from analyses that are off
    expect(text()).toContain('We found 4 of 23 values');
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
    const read = vi.fn(async () => parseCeph(REPORT));
    mount(<Harness read={read} />);
    await openDialog();
    choose(file());
    await flush(30);
    click(button(/^Fill 5 values/)!);
    await flush(30);
    expect(latest!._sets).toBeUndefined();
  });
});
