import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { FakeDrive, makeCase, makePhoto } from '@/features/drive/fakeDrive';
import { setFullPhotoSource } from '@/features/drive/fullPhotos';
import { photoSignature } from '@/features/drive/serialize';
import type { ReadSource } from '@/features/photos/ocr';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { PatientStep } from './PatientStep';

const mocks = vi.hoisted(() => ({
  read: vi.fn(async (_sources: unknown[], _opts?: unknown) => ({ fields: {}, stats: { passes: 0, ms: 0, perPicture: [], arabicUnavailable: false, timedOut: false } })),
}));
// the real module, with the on-device reader replaced by a scripted one
vi.mock('@/features/photos/ocr', async (orig) => ({ ...(await orig<typeof import('@/features/photos/ocr')>()), readPatient: mocks.read }));
vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;

async function seedXray() {
  const cat = photoCategoriesFor(getSpecialty('endo')).find((c) => ['opg', 'ceph', 'rad'].includes(c.kind ?? ''))!;
  const c = makeCase('c1', 5000, { driveSyncedAt: 5000 });
  await db.cases.put(c);
  const full = makePhoto('c1', 0, { category: cat.id });
  drive.fulls.set('c1/c1-p0', full.blob);
  const row: PhotoRecord = { ...full, blob: full.thumb, pending: true, driveSig: photoSignature(full), driveFileId: null, driveSyncedAt: 1000 };
  await db.photos.put(row);
  useEditor.setState({ c, photos: [row], loading: false, missing: false });
}
async function seedNoPhotos() {
  const c = makeCase('c1', 5000);
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], loading: false, missing: false });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><PatientStep /></MemoryRouter>));
}
const flush = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Waits (polling) for something that depends on a lazy chunk or a database, so a busy machine does not make the test flaky. */
const until = async (cond: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await flush(25);
};
const buttons = () => [...document.body.querySelectorAll('button')] as HTMLButtonElement[];
const readButton = () => buttons().find((b) => b.textContent === i18n.t('patientRead.button'));
const startReading = () => buttons().find((b) => b.textContent === i18n.t('patientRead.read'))!;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
});
beforeEach(async () => {
  userId = `ocr-gate-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  online = true;
  mocks.read.mockClear();
  setFullPhotoSource({ provider: drive, db, isOnline: () => online });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  setFullPhotoSource(null);
  useEditor.setState({ c: null, photos: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('reading patient details from the Patient step', () => {
  it('the button is there with no radiograph in the case, and opens the sources', async () => {
    await seedNoPhotos();
    await render();
    expect(readButton()).toBeTruthy();
    await act(async () => readButton()!.click());
    await until(() => !!document.body.textContent?.includes(i18n.t('patientRead.title')));
    expect(document.body.textContent).toContain(i18n.t('patientRead.title'));
    expect(document.body.textContent).toContain(i18n.t('patientRead.noPictures'));
  });

  it('the old silent auto-fill button is gone', async () => {
    await seedXray();
    await render();
    expect(buttons().some((b) => b.textContent === 'Auto-fill from X-ray')).toBe(false);
    expect(readButton()).toBeTruthy();
  });

  it('a preview is completed first, and the text is read from the real image', async () => {
    await seedXray();
    await render();
    await act(async () => readButton()!.click());
    await until(() => buttons().some((b) => b.textContent === i18n.t('patientRead.read')));
    await act(async () => startReading().click());
    await until(() => mocks.read.mock.calls.length > 0);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    const sources = mocks.read.mock.calls[0]![0] as ReadSource[];
    expect(sources).toHaveLength(1);
    expect(sources[0]!.kind).toBe('photo');
    expect((sources[0] as { blob: { size: number } }).blob.size).toBe(100); // the full image, not the 10-byte thumbnail
  });

  it('offline: nothing is read from the small preview; the dentist is told why', async () => {
    await seedXray();
    online = false;
    await render();
    await act(async () => readButton()!.click());
    await until(() => buttons().some((b) => b.textContent === i18n.t('patientRead.read')));
    await act(async () => startReading().click());
    await until(() => !!document.body.textContent?.includes('You are offline'));
    expect(mocks.read).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('You are offline, so the full-size photos cannot be downloaded yet.');
  });
});
