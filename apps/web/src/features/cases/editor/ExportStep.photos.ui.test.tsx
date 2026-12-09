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
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

const mocks = vi.hoisted(() => ({
  generateFiles: vi.fn(async (_c: unknown, _sp: unknown, photos: { pending?: boolean }[]) => ({ files: [], errors: [], seen: photos.map((p) => !!p.pending) })),
  toast: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', () => ({
  trackFeature: vi.fn(async () => undefined),
  trackCaseCreated: vi.fn(),
  trackCaseDeleted: vi.fn(),
  trackStatusChanged: vi.fn(),
  trackCaseExported: vi.fn(async () => undefined),
}));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;

async function seed(count: number) {
  const c = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, driveSyncedAt: 5000 });
  await db.cases.put(c);
  const rows: PhotoRecord[] = [];
  for (let i = 0; i < count; i++) {
    const full = makePhoto('c1', i);
    drive.fulls.set(`c1/${full.id}`, full.blob);
    rows.push({ ...full, blob: full.thumb, pending: true, driveSig: photoSignature(full), driveFileId: null, driveSyncedAt: 1000 + i });
  }
  await db.photos.bulkPut(rows);
  useEditor.setState({ c, photos: await db.photos.toArray(), loading: false, missing: false });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.getAttribute('class')?.includes('h-12')) as HTMLButtonElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-gate-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  online = true;
  mocks.generateFiles.mockClear();
  mocks.toast.mockClear();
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

describe('the Generate button is a hard gate on small previews', () => {
  it('waits for the full photos (button says "Downloading photos 1 of 2…"), then builds the files from the COMPLETE photos', async () => {
    await seed(2);
    getSpecialty('endo');
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    drive.before = async (call) => {
      if (call.startsWith('getPhoto')) await hold;
    };
    await render();
    await act(async () => generate().click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(generate().textContent).toMatch(/Downloading photos \d of 2…/);
    expect(mocks.generateFiles).not.toHaveBeenCalled();

    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    const photos = mocks.generateFiles.mock.calls[0]![2];
    expect(photos).toHaveLength(2);
    expect(photos.every((p) => !p.pending)).toBe(true);
    expect(generate().textContent).not.toMatch(/Downloading/);
  });

  it('offline: nothing is built or charged, and the dentist is told why', async () => {
    await seed(2);
    online = false;
    await render();
    await act(async () => generate().click());
    await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('You are offline, so the full-size photos cannot be downloaded yet.'), { tone: 'error' });
    expect(generate().disabled).toBe(false); // can try again
  });
});
