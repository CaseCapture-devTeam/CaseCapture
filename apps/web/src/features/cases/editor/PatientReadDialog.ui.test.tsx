import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { PatientReadError, type FieldReading, type PatientField, type PatientReadResult, type ReadSource, readPatient } from '@/features/photos/ocr';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import PatientReadDialog from './PatientReadDialog';

const mocks = vi.hoisted(() => ({ track: vi.fn(async () => undefined) }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: mocks.track, trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const stats = { passes: 1, ms: 10, perPicture: [], arabicUnavailable: false, timedOut: false };
function reading(field: PatientField, value: string, over: Partial<FieldReading> = {}): FieldReading {
  return { field, value, confidence: 92, source: 'picture', flags: [], labelled: true, alternatives: [], ...over };
}
const result = (...fields: FieldReading[]): PatientReadResult => ({ fields: Object.fromEntries(fields.map((f) => [f.field, f])), stats });

type Reader = typeof readPatient;
const scripted = (r: PatientReadResult | (() => Promise<PatientReadResult>)): ReturnType<typeof vi.fn<Reader>> =>
  vi.fn<Reader>(async () => (typeof r === 'function' ? r() : r));

function radiographCategory() {
  return photoCategoriesFor(getSpecialty('endo')).find((c) => ['opg', 'ceph', 'rad'].includes(c.kind ?? ''))!;
}
function otherCategory() {
  return photoCategoriesFor(getSpecialty('endo')).find((c) => !['opg', 'ceph', 'rad'].includes(c.kind ?? ''))!;
}

async function seed(photos: PhotoRecord[] = [], over: Parameters<typeof makeCase>[2] = {}) {
  const c = makeCase('c1', 5000, over);
  useEditor.setState({ c, photos, loading: false, missing: false });
  return c;
}

const onClose = vi.fn();

async function render(props: Partial<React.ComponentProps<typeof PatientReadDialog>> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <PatientReadDialog open onClose={onClose} {...props} />
        <ToastHost />
      </>,
    ),
  );
  await flush();
}
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
const q = (sel: string) => document.body.querySelector(sel) as HTMLElement | null;
const all = (sel: string) => [...document.body.querySelectorAll(sel)] as HTMLElement[];
const buttonByText = (text: string) => all('button').find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement | undefined;
const tx = (key: string, o?: Record<string, unknown>) => i18n.t(key, o) as string;
const click = async (el: HTMLElement | null | undefined) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
  await flush();
};
const checkbox = (field: PatientField) => q(`input[aria-label="${tx('patientRead.tick', { field: tx(`patient.${field}`) })}"]`) as HTMLInputElement;
const valueInput = (field: PatientField) => q(`#pr-${field}`) as HTMLInputElement;
const typeInto = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const chooseFiles = async (input: HTMLInputElement, files: File[]) => {
  await act(async () => {
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
};
const readNow = () => click(buttonByText(tx('patientRead.read')));
const patient = () => useEditor.getState().c!.patient;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
});
beforeEach(async () => {
  userId = `pr-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  onClose.mockClear();
  mocks.track.mockClear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('choosing where to read from', () => {
  it('pre-selects the radiographs, lists every picture of the case, and reads what is selected', async () => {
    const xray = makePhoto('c1', 0, { category: radiographCategory().id, name: 'opg.jpg' });
    const smile = makePhoto('c1', 1, { category: otherCategory().id, name: 'smile.jpg' });
    await seed([xray, smile]);
    const reader = scripted(result(reading('name', 'John Smith')));
    await render({ reader });
    const pics = all('ul button[aria-pressed]');
    expect(pics).toHaveLength(2);
    expect(pics.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    await click(pics[1]);
    expect(pics[1].getAttribute('aria-pressed')).toBe('true');
    await readNow();
    const sources = reader.mock.calls[0][0] as ReadSource[];
    expect(sources.map((s) => s.kind)).toEqual(['photo', 'photo']);
    expect(sources.map((s) => (s as { id?: string }).id)).toEqual([xray.id, smile.id]);
  });

  it('reads the un-edited copy of an edited picture', async () => {
    const orig = new Blob(['original-bytes']);
    const xray = makePhoto('c1', 0, { category: radiographCategory().id, orig });
    await seed([xray]);
    const reader = scripted(result(reading('name', 'John Smith')));
    await render({ reader });
    await readNow();
    expect((reader.mock.calls[0][0][0] as { blob: Blob }).blob).toBe(orig);
  });

  it('works without any radiograph: the button is there, nothing is selected, Read waits for a source', async () => {
    await seed([makePhoto('c1', 0, { category: otherCategory().id })]);
    await render({ reader: scripted(result()) });
    expect(all('ul button[aria-pressed="true"]')).toHaveLength(0);
    expect(buttonByText(tx('patientRead.read'))!.disabled).toBe(true);
  });

  it('a case with no pictures says so and still offers the other sources', async () => {
    await seed([]);
    await render({ reader: scripted(result()) });
    expect(document.body.textContent).toContain(tx('patientRead.noPictures'));
    expect(buttonByText(tx('patientRead.chooseFile'))).toBeTruthy();
    expect(buttonByText(tx('patientRead.takePhoto'))).toBeTruthy();
    expect(buttonByText(tx('patientRead.pasteText'))).toBeTruthy();
  });

  it('Choose a file: any file type (no filter that would grey out .dcm), added to the list, can be removed', async () => {
    await seed([]);
    const reader = scripted(result(reading('name', 'Jane Doe')));
    await render({ reader });
    const input = q('[data-testid="pr-file"]') as HTMLInputElement;
    expect(input.hasAttribute('accept')).toBe(false);
    const dcm = new File(['x'], 'case.dcm');
    await chooseFiles(input, [dcm]);
    expect(document.body.textContent).toContain('case.dcm');
    await click(q('button[aria-label="Remove case.dcm"]'));
    expect(document.body.textContent).not.toContain('case.dcm');
    await chooseFiles(input, [dcm]);
    await readNow();
    const sources = reader.mock.calls[0][0] as ReadSource[];
    expect(sources).toEqual([{ kind: 'file', file: dcm, name: 'case.dcm' }]);
  });

  it('Take a photo: opens the rear camera and reads the picture taken', async () => {
    await seed([]);
    const reader = scripted(result(reading('name', 'Jane Doe')));
    await render({ reader });
    const cam = q('[data-testid="pr-camera"]') as HTMLInputElement;
    expect(cam.getAttribute('capture')).toBe('environment');
    expect(cam.getAttribute('accept')).toBe('image/*');
    const shot = new File(['jpeg'], 'IMG_1.jpg', { type: 'image/jpeg' });
    await chooseFiles(cam, [shot]);
    await readNow();
    expect(reader.mock.calls[0][0]).toEqual([{ kind: 'photo', blob: shot, name: 'IMG_1.jpg' }]);
  });

  it('Paste text: a text box appears and its text is read', async () => {
    await seed([]);
    const reader = scripted(result(reading('name', 'Jane Doe', { source: 'text' })));
    await render({ reader });
    expect(q('#pr-paste')).toBeNull();
    await click(buttonByText(tx('patientRead.pasteText')));
    const box = q('#pr-paste') as HTMLTextAreaElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(box, 'Name: Jane Doe');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await readNow();
    expect(reader.mock.calls[0][0]).toEqual([{ kind: 'text', text: 'Name: Jane Doe' }]);
  });

  it('prepares the pictures first (full size) when asked to, and reads the records it gets back', async () => {
    const xray = makePhoto('c1', 0, { category: radiographCategory().id });
    await seed([xray]);
    const full = { ...xray, blob: new Blob(['the full image']) };
    const loadPhotos = vi.fn(async () => [full]);
    const reader = scripted(result(reading('name', 'John Smith')));
    await render({ reader, loadPhotos });
    await readNow();
    expect(loadPhotos).toHaveBeenCalledWith([xray.id]);
    expect((reader.mock.calls[0][0][0] as { blob: Blob }).blob).toBe(full.blob);
  });
});

describe('the review', () => {
  const pick = () => seed([makePhoto('c1', 0, { category: radiographCategory().id })]);

  it('ticks only what is empty now AND labelled AND sure AND unflagged', async () => {
    await pick();
    await render({
      reader: scripted(
        result(
          reading('name', 'John Smith'), // ticked
          reading('dob', '12-03-1990', { flags: ['ambiguous-date'], alternatives: [{ value: '03-12-1990', confidence: 50 }] }), // flagged
          reading('gender', 'Male', { labelled: false, flags: ['unlabelled'], confidence: 55 }), // a guess
          reading('age', '36 Y', { flags: ['derived'] }), // derived
          reading('fileNo', 'A-77421', { confidence: 60 }), // not sure
        ),
      ),
    });
    await readNow();
    expect(checkbox('name').checked).toBe(true);
    for (const f of ['dob', 'gender', 'age', 'fileNo'] as const) expect(checkbox(f).checked, f).toBe(false);
    // plain words about each flag
    expect(document.body.textContent).toContain(tx('patientRead.flagAmbiguous'));
    expect(document.body.textContent).toContain(tx('patientRead.flagDerived'));
    expect(document.body.textContent).toContain(tx('patientRead.flagUnlabelled'));
    expect(document.body.textContent).toContain(tx('patientRead.lowConfidence'));
    // where each value came from
    expect(document.body.textContent).toContain(tx('patientRead.sourcePicture'));
  });

  it('a value that would replace what the case already has is shown and left unticked', async () => {
    await seed([makePhoto('c1', 0, { category: radiographCategory().id })], { patient: { ...makeCase('x').patient, name: 'Old Name', fileNo: 'F-1' } });
    await render({ reader: scripted(result(reading('name', 'John Smith'), reading('fileNo', 'F-1'), reading('dob', '12-03-1990'))) });
    await readNow();
    expect(checkbox('name').checked).toBe(false);
    expect(document.body.textContent).toContain('Replaces “Old Name”');
    // the same value again: nothing to fill
    expect(checkbox('fileNo').disabled).toBe(true);
    expect(document.body.textContent).toContain(tx('patientRead.alreadySame'));
    // an empty field is still ticked
    expect(checkbox('dob').checked).toBe(true);
    await click(checkbox('name'));
    expect(checkbox('name').checked).toBe(true);
  });

  it('shows where a value was read (the strip), the source chip, and other readings as chips that replace the value', async () => {
    await pick();
    const strip = new Blob(['jpeg']);
    await render({
      reader: scripted(
        result(
          reading('dob', '03-04-1990', { flags: ['ambiguous-date'], alternatives: [{ value: '04-03-1990', confidence: 50 }], where: { index: 0, rect: { x: 0, y: 0, w: 10, h: 10 }, strip } }),
          reading('name', 'Anna Mueller', { source: 'dicom' }),
          reading('gender', 'Female', { source: 'pdf' }),
          reading('age', '30 Y', { source: 'text' }),
        ),
      ),
    });
    await readNow();
    expect(q(`img[alt="${tx('patientRead.stripAlt', { field: tx('patient.dob') })}"]`)).toBeTruthy();
    for (const k of ['sourceDicom', 'sourcePdf', 'sourceText', 'sourcePicture']) expect(document.body.textContent).toContain(tx(`patientRead.${k}`));
    expect(valueInput('dob').value).toBe('03-04-1990');
    await click(q('button[aria-label="Use 04-03-1990"]'));
    expect(valueInput('dob').value).toBe('04-03-1990');
  });

  it('Fill writes the ticked, edited values in one change, tells which, and Undo takes them back', async () => {
    await pick();
    await render({ reader: scripted(result(reading('name', 'John Smith'), reading('dob', '12-03-1990', { flags: ['ambiguous-date'] }), reading('gender', 'Male'))) });
    await readNow();
    await typeInto(valueInput('name'), 'John A Smith'); // corrected before filling
    await click(checkbox('dob')); // the dentist ticks the flagged one
    const history = useEditor.getState().past.length;
    await click(buttonByText(tx('patientRead.fill')));
    expect(patient()).toMatchObject({ name: 'John A Smith', dob: '12-03-1990', gender: 'Male' });
    expect(onClose).toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalledWith('ocr', 'endo');
    // counted once each, as its own feature, with the specialty only
    expect(mocks.track.mock.calls.filter((a) => (a as unknown[])[0] === 'patient_read')).toEqual([['patient_read', 'endo']]);
    expect(mocks.track.mock.calls.filter((a) => (a as unknown[])[0] === 'ocr')).toHaveLength(1);
    const toastText = document.body.textContent ?? '';
    expect(toastText).toContain(`Filled: ${tx('patient.name')}, ${tx('patient.dob')}, ${tx('patient.gender')}`);
    // one change in the editor's history
    expect(useEditor.getState().past.length - history).toBe(1);
    await click(all('button').find((b) => b.textContent === tx('common.undo')));
    expect(patient()).toMatchObject({ name: '', dob: '', gender: '' });
  });

  it('Undo leaves a value alone that was changed after filling', async () => {
    await pick();
    await render({ reader: scripted(result(reading('name', 'John Smith'), reading('gender', 'Male'))) });
    await readNow();
    await click(buttonByText(tx('patientRead.fill')));
    useEditor.getState().update((d) => {
      d.patient.name = 'Typed Later';
    });
    await click(all('button').find((b) => b.textContent === tx('common.undo')));
    expect(patient().name).toBe('Typed Later');
    expect(patient().gender).toBe('');
  });

  it('with nothing ticked Fill is disabled', async () => {
    await pick();
    await render({ reader: scripted(result(reading('dob', '12-03-1990', { flags: ['ambiguous-date'] }))) });
    await readNow();
    expect(buttonByText(tx('patientRead.fill'))!.disabled).toBe(true);
    await click(checkbox('dob'));
    expect(buttonByText(tx('patientRead.fill'))!.disabled).toBe(false);
  });

  it('name and file number are locked after a paid export: shown, not editable, never filled', async () => {
    await seed([makePhoto('c1', 0, { category: radiographCategory().id })], { countedAt: 1234 });
    await render({ reader: scripted(result(reading('name', 'John Smith'), reading('fileNo', 'A-1'), reading('age', '40 Y'))) });
    await readNow();
    expect(checkbox('name').disabled).toBe(true);
    expect(checkbox('name').checked).toBe(false);
    expect(valueInput('name').readOnly).toBe(true);
    expect(checkbox('fileNo').disabled).toBe(true);
    expect(document.body.textContent).toContain(tx('reuse.locked'));
    expect(checkbox('age').checked).toBe(true);
    await click(buttonByText(tx('patientRead.fill')));
    expect(patient()).toMatchObject({ name: '', fileNo: '', age: '40 Y' });
  });

  describe('the age worked out from the date of birth', () => {
    const derived = (over: Partial<FieldReading> = {}) => reading('age', '41 Y', { flags: ['derived'], ...over });

    it('is ticked with a ticked, unflagged date of birth, and follows its edits', async () => {
      await pick();
      await render({ reader: scripted(result(reading('name', 'John Smith'), reading('dob', '12-03-1985'), derived())) });
      await readNow();
      expect(checkbox('dob').checked).toBe(true);
      expect(checkbox('age').checked).toBe(true);
      expect(valueInput('age').value).toBe('41 Y');
      // the date is corrected: the age is recomputed (a birthday in 2000 is 26 on 2026-10-03; use a fixed far year to stay date-proof)
      await typeInto(valueInput('dob'), '01/01/2000');
      expect(checkbox('age').checked).toBe(true);
      expect(valueInput('age').value).toMatch(/^\d+ Y$/);
      expect(valueInput('age').value).not.toBe('41 Y');
      // an unparseable date unticks the age
      await typeInto(valueInput('dob'), 'sometime in May');
      expect(checkbox('age').checked).toBe(false);
    });

    it('unticking the date of birth unticks the age, ticking it again ticks it back', async () => {
      await pick();
      await render({ reader: scripted(result(reading('dob', '12-03-1985'), derived())) });
      await readNow();
      await click(checkbox('dob'));
      expect(checkbox('age').checked).toBe(false);
      await click(checkbox('dob'));
      expect(checkbox('age').checked).toBe(true);
    });

    it('stays unticked when the date of birth is flagged, or the case already has an age; an age the dentist touched is theirs', async () => {
      await pick();
      await render({ reader: scripted(result(reading('dob', '12-03-1985', { flags: ['ambiguous-date'] }), derived({ flags: ['derived', 'ambiguous-date'] }))) });
      await readNow();
      expect(checkbox('age').checked).toBe(false);
      await click(checkbox('dob'));
      expect(checkbox('age').checked).toBe(false); // a doubtful date does not carry its age with it
      await act(async () => root!.unmount());
      root = null;
      host?.remove();

      await seed([makePhoto('c1', 0, { category: radiographCategory().id })], { patient: { ...makeCase('x').patient, age: '30' } });
      await render({ reader: scripted(result(reading('dob', '12-03-1985'), derived())) });
      await readNow();
      expect(checkbox('dob').checked).toBe(true);
      expect(checkbox('age').checked).toBe(false);
    });

    it('fills the date and its age together, in one change', async () => {
      await pick();
      await render({ reader: scripted(result(reading('dob', '12-03-1985'), derived())) });
      await readNow();
      await click(buttonByText(tx('patientRead.fill')));
      expect(patient()).toMatchObject({ dob: '12-03-1985', age: '41 Y' });
    });
  });

  it('lists what was not found', async () => {
    await pick();
    await render({ reader: scripted(result(reading('name', 'John Smith'))) });
    await readNow();
    expect(document.body.textContent).toContain(tx('patientRead.notFound', { fields: [tx('patient.age'), tx('patient.dob'), tx('patient.gender'), tx('patient.fileNo')].join(', ') }));
  });

  it('"Read something else" goes back to the sources', async () => {
    await pick();
    await render({ reader: scripted(result(reading('name', 'John Smith'))) });
    await readNow();
    await click(buttonByText(tx('patientRead.readAgain')));
    expect(q('[data-testid="pr-file"]')).toBeTruthy();
  });
});

describe('progress, cancel and errors', () => {
  const pick = () => seed([makePhoto('c1', 0, { category: radiographCategory().id })]);

  it('shows plain progress, and Cancel stops the reading and goes back', async () => {
    await pick();
    let signal: AbortSignal | undefined;
    const reader = vi.fn<Reader>(async (_s, o) => {
      signal = o?.signal;
      o?.onStatus?.({ step: 'reading', picture: 1, of: 2 });
      return new Promise<PatientReadResult>((_, reject) => o?.signal?.addEventListener('abort', () => reject(new PatientReadError('aborted'))));
    });
    await render({ reader });
    await readNow();
    expect(q('[role="dialog"] [role="status"]')?.textContent).toContain('Reading picture 1 of 2');
    await click(buttonByText(tx('patientRead.cancel')));
    expect(signal?.aborted).toBe(true);
    expect(q('[data-testid="pr-file"]')).toBeTruthy();
    expect(q('[role="alert"]')).toBeNull();
  });

  it('closing the dialog while reading stops the reading', async () => {
    await pick();
    let signal: AbortSignal | undefined;
    const reader = vi.fn<Reader>(async (_s, o) => {
      signal = o?.signal;
      return new Promise<PatientReadResult>(() => undefined);
    });
    await render({ reader });
    await readNow();
    await act(async () => root!.unmount());
    root = null;
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['engine', 'errEngine'],
    ['timeout', 'errTimeout'],
    ['unreadable', 'errUnreadable'],
  ] as const)('a %s error is explained in plain words, with a way back', async (code, key) => {
    await pick();
    await render({ reader: vi.fn<Reader>(async () => Promise.reject(new PatientReadError(code))) });
    await readNow();
    expect(q('[role="alert"]')?.textContent).toContain(tx(`patientRead.${key}`));
    await click(buttonByText(tx('patientRead.readAgain')));
    expect(q('[data-testid="pr-file"]')).toBeTruthy();
  });

  it('an unexpected failure gets a friendly message', async () => {
    await pick();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await render({ reader: vi.fn<Reader>(async () => Promise.reject(new Error('boom'))) });
    await readNow();
    err.mockRestore();
    expect(q('[role="alert"]')?.textContent).toContain(tx('patientRead.errFailed'));
  });

  it('nothing found: says so', async () => {
    await pick();
    await render({ reader: scripted(result()) });
    await readNow();
    expect(q('[role="alert"]')?.textContent).toContain(tx('patientRead.errNothing'));
  });

  it('pictures that cannot be made ready (offline) are explained, and the reader is not started', async () => {
    await pick();
    const reader = scripted(result());
    const loadPhotos = vi.fn(async () => Promise.reject(new FullPhotosError('offline', 1)));
    await render({ reader, loadPhotos });
    await readNow();
    expect(q('[role="alert"]')?.textContent).toContain(tx('drive.photos.offline'));
    expect(reader).not.toHaveBeenCalled();
  });
});

describe('Arabic', () => {
  it('reads in Arabic (the reader is told), right-to-left safe, with Arabic text everywhere', async () => {
    await i18n.changeLanguage('ar');
    await seed([makePhoto('c1', 0, { category: radiographCategory().id })]);
    const reader = scripted(result(reading('name', 'أحمد علي'), reading('dob', '15-03-1990', { flags: ['ambiguous-date'] })));
    await render({ reader });
    expect(document.body.textContent).toContain(tx('patientRead.title'));
    expect(tx('patientRead.title')).toBe('قراءة بيانات المريض');
    await readNow();
    expect(reader.mock.calls[0][1]?.lang).toBe('ar');
    expect(valueInput('name').value).toBe('أحمد علي');
    expect(valueInput('name').getAttribute('dir')).toBe('auto');
    expect(document.body.textContent).toContain('قد يكون اليوم والشهر معكوسين');
    await click(buttonByText(tx('patientRead.fill')));
    expect(patient().name).toBe('أحمد علي');
    await i18n.changeLanguage('en');
  });
});
