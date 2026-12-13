import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import type { PhotoRecord } from '@/domain/types';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeDrive, makeCase, makePhoto } from './fakeDrive';
import { setFullPhotoSource } from './fullPhotos';
import { PendingBadge, PendingPhotosNotice } from './PendingPhotos';
import { photoSignature } from './serialize';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let drive: FakeDrive;
let online: boolean;

async function seed(count: number) {
  const c = makeCase('c1', 5000, { driveSyncedAt: 5000 });
  await db.cases.put(c);
  const rows: PhotoRecord[] = [];
  for (let i = 0; i < count; i++) {
    const full = makePhoto('c1', i);
    drive.fulls.set(`c1/${full.id}`, full.blob);
    rows.push({ ...full, blob: full.thumb, pending: true, driveSig: photoSignature(full), driveFileId: null, driveSyncedAt: 1000 + i });
  }
  await db.photos.bulkPut(rows);
  useEditor.setState({ c, photos: await db.photos.toArray() });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PendingPhotosNotice />));
}
const flush = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const text = () => host!.textContent ?? '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-pending-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  drive = new FakeDrive();
  online = true;
  useSession.setState({ online: true });
  setFullPhotoSource({ provider: drive, db, isOnline: () => online });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  setFullPhotoSource(null);
  useEditor.setState({ c: null, photos: [] });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the editor line about photos that are still previews', () => {
  it('opening a case downloads its photos in the background: "Downloading photos 1 of 3…", then it disappears and the photos are complete', async () => {
    await seed(3);
    drive.delay = 25;
    await render();
    await flush(20);
    expect(host!.querySelector('[role="status"]')!.textContent).toMatch(/Downloading photos \d of 3…/);
    await flush(400);
    expect(host!.querySelector('[data-pending-photos]')).toBeNull();
    expect(useEditor.getState().photos.every((p) => !p.pending)).toBe(true);
    // Not an edit: the case is exactly as it was.
    expect(await db.cases.get('c1')).toMatchObject({ updatedAt: 5000, driveSyncedAt: 5000 });
  });

  it('shows nothing when every photo is complete', async () => {
    await db.cases.put(makeCase('c1'));
    await db.photos.put(makePhoto('c1', 0));
    useEditor.setState({ c: makeCase('c1'), photos: await db.photos.toArray() });
    await render();
    expect(host!.innerHTML).toBe('');
    expect(drive.calls).toEqual([]);
  });

  it('offline: says so plainly, with Try again; when the internet is back it tries again by itself', async () => {
    await seed(2);
    online = false;
    await render();
    await flush();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('You are offline, so the full-size photos cannot be downloaded yet.');
    expect([...host!.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
    expect(useEditor.getState().photos.some((p) => p.pending)).toBe(true);

    online = true;
    await act(async () => useSession.setState({ online: false }));
    await act(async () => useSession.setState({ online: true }));
    await flush(200);
    expect(host!.querySelector('[data-pending-photos]')).toBeNull();
    expect(useEditor.getState().photos.every((p) => !p.pending)).toBe(true);
  });

  it('Try again after a failure carries on with what is left', async () => {
    await seed(2);
    drive.fail('getPhoto', () => new Error('boom'), 99);
    await render();
    await flush();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('The photos could not be downloaded. Please try again.');
    drive.failures = [];
    await act(async () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click());
    await flush(200);
    expect(host!.querySelector('[data-pending-photos]')).toBeNull();
  });

  it('Drive disconnected: explains, and offers no Try again (it cannot help)', async () => {
    await seed(1);
    setFullPhotoSource(null);
    await render();
    await flush();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Google Drive is not connected');
    expect([...host!.querySelectorAll('button')]).toHaveLength(0);
  });

  it('is in Arabic for an Arabic app', async () => {
    await i18n.changeLanguage('ar');
    await seed(1);
    online = false;
    await render();
    await flush();
    expect(text()).toContain(i18n.t('drive.photos.offline'));
    expect(text()).toMatch(/[؀-ۿ]/);
  });
});

describe('the "low quality until downloaded" mark', () => {
  async function renderBadge(label: boolean) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<div style={{ position: 'relative' }}><PendingBadge label={label} /></div>));
  }
  it('has the words (EN and AR) as a label on big photos and for screen readers on small ones', async () => {
    await renderBadge(true);
    expect(text()).toBe('Low quality until downloaded');
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    await renderBadge(false);
    expect(host!.querySelector('[data-pending-badge]')!.getAttribute('title')).toBe('Low quality until downloaded');
    expect(host!.querySelector('.sr-only')!.textContent).toBe('Low quality until downloaded');
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    await i18n.changeLanguage('ar');
    await renderBadge(true);
    expect(text()).toBe(i18n.t('drive.photos.lowQuality'));
    expect(text()).toMatch(/[؀-ۿ]/);
  });
});
