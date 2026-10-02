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
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { PatientStep } from './PatientStep';

const mocks = vi.hoisted(() => ({ read: vi.fn(async (_blobs: Blob[], _on?: (m: string) => void) => null as null) }));
vi.mock('@/features/photos/ocr', () => ({ readPatientFromImages: mocks.read }));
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
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><PatientStep /></MemoryRouter>));
}
const readButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === i18n.t('patient.ocr')) as HTMLButtonElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

describe('reading patient details from an X-ray uses the full image', () => {
  it('a preview is completed first, and the text is read from the real image', async () => {
    await seedXray();
    await render();
    await act(async () => readButton().click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 80))));
    expect(mocks.read).toHaveBeenCalledTimes(1);
    const blobs = mocks.read.mock.calls[0]![0] as unknown as { size: number }[];
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.size).toBe(100); // the full image, not the 10-byte thumbnail
  });

  it('offline: nothing is read from the small preview; the dentist is told why', async () => {
    await seedXray();
    online = false;
    await render();
    await act(async () => readButton().click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
    expect(mocks.read).not.toHaveBeenCalled();
    expect(host!.textContent).toContain('You are offline, so the full-size photos cannot be downloaded yet.');
  });
});
