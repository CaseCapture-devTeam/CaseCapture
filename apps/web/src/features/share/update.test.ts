import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARE_MAX_BYTES } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';

const mocks = vi.hoisted(() => ({ put: vi.fn(), build: vi.fn(), photos: vi.fn(), fullPhotos: vi.fn(), readable: vi.fn(), sendPreview: vi.fn() }));
vi.mock('@/features/chatPreview/sync', async (orig) => ({ ...(await orig<typeof import('@/features/chatPreview/sync')>()), sendPreview: mocks.sendPreview }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), updateShareCopy: mocks.put }));
vi.mock('./build', async (orig) => ({ ...(await orig<typeof import('./build')>()), buildShareHtml: mocks.build }));
vi.mock('@/features/cases/repo', async (orig) => ({ ...(await orig<typeof import('@/features/cases/repo')>()), listPhotos: mocks.photos }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos: mocks.fullPhotos }));
vi.mock('@/features/photos/health/guard', async (orig) => ({ ...(await orig<typeof import('@/features/photos/health/guard')>()), assertAllReadable: mocks.readable }));

import { ShareCreateError } from './api';
import { decryptHtml, generateKey, importKey } from './crypto';
import { loadShares, rememberShare, type ShareLocal } from './store';
import { updateSharedCopy } from './update';

let userId = '';
let n = 0;
const sp = getSpecialty('ortho');
const dto = { id: 'AbCdEfGhIjKlMnOp', createdAt: 1, firstOpenedAt: null, diesAt: 777, size: 10, openCount: 0, lastOpenedAt: null, caseRef: null, keyBox: null, scope: null, hidePatient: null, rev: 1 };
let local: ShareLocal;
let keyB64 = '';
let caseId = '';

beforeEach(async () => {
  userId = `share-update-${++n}`;
  await openUserDb(userId);
  keyB64 = (await generateKey()).keyB64;
  const c = blankCase(sp);
  caseId = c.id;
  local = { shareId: dto.id, caseId, key: keyB64, hidePatient: false, scope: 'full', createdAt: 1, diesAt: 5, sharedAt: 1 };
  await rememberShare(local);
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.fullPhotos.mockResolvedValue(undefined);
  mocks.photos.mockResolvedValue([]);
  mocks.readable.mockResolvedValue(undefined);
  mocks.build.mockResolvedValue({ html: '<html>new copy</html>', bytes: 21, hasFacePhotos: false });
  mocks.put.mockResolvedValue(dto);
  mocks.sendPreview.mockResolvedValue('sent');
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const run = (over: { faceOk?: boolean } = {}) => updateSharedCopy({ c: { ...blankCase(sp), id: caseId }, sp, local, journey: true, ...over });

describe('Update the shared copy', () => {
  it('sends the chat preview card again with the page: the same link, and only the first name of the patient, and only when the link shows the name', async () => {
    await run();
    expect(mocks.sendPreview).toHaveBeenCalledTimes(1);
    expect(mocks.sendPreview.mock.calls[0]![0]).toMatchObject({ kind: 'share', id: dto.id, showName: true }); // hidePatient is false on this link
    mocks.sendPreview.mockClear();
    local = { ...local, hidePatient: true };
    await run();
    expect(mocks.sendPreview.mock.calls[0]![0]).toMatchObject({ kind: 'share', id: dto.id, showName: false });
  });

  it('a card that cannot be sent never fails the update', async () => {
    mocks.sendPreview.mockResolvedValue('failed');
    expect((await run()).kind).toBe('done');
  });

  it('does not send the card when the page itself was not updated (a face to confirm, too large, gone)', async () => {
    mocks.build.mockResolvedValue({ html: '<html></html>', bytes: 21, hasFacePhotos: true });
    expect((await run()).kind).toBe('consent');
    mocks.build.mockResolvedValue({ html: '<html></html>', bytes: SHARE_MAX_BYTES, hasFacePhotos: false });
    expect((await run()).kind).toBe('too_large');
    expect(mocks.sendPreview).not.toHaveBeenCalled();
  });

  it('builds again with the choices the link was made with, locks it with the SAME key and replaces it under the same link', async () => {
    const out = await run();
    expect(out.kind).toBe('done');
    expect(mocks.build.mock.calls[0]![3]).toMatchObject({ hidePatient: false, scope: 'full', journey: true });
    expect(mocks.put).toHaveBeenCalledTimes(1);
    const [id, bytes] = mocks.put.mock.calls[0]! as [string, Uint8Array];
    expect(id).toBe(dto.id);
    // the uploaded bytes open with the link's own key, to the new page
    expect(await decryptHtml(bytes, await importKey(keyB64))).toBe('<html>new copy</html>');
    // the device notes when it was made and when the link now ends, and keeps the key
    const [kept] = await loadShares(caseId);
    expect(kept).toMatchObject({ key: keyB64, diesAt: 777 });
    expect(kept!.sharedAt).toBeGreaterThan(1);
  });

  it('remembers on the device whether the page now carries the Pro identity card, so a link made before the card existed is brought up to date once', async () => {
    mocks.build.mockResolvedValue({ html: '<html>with card</html>', bytes: 22, hasFacePhotos: false, card: true });
    const out = await run();
    expect(out.kind).toBe('done');
    expect((await loadShares(caseId))[0]!.card).toBe(true);
    // an update that built no card (the dentist is not on Pro now) clears the memory
    await rememberShare({ ...local, card: true });
    mocks.build.mockResolvedValue({ html: '<html>plain</html>', bytes: 18, hasFacePhotos: false, card: false });
    await updateSharedCopy({ c: { ...blankCase(sp), id: caseId }, sp, local: { ...local, card: true }, journey: true });
    expect((await loadShares(caseId))[0]!.card).toBeUndefined();
  });

  it('asks about a new face photo before anything is sent, and goes on once the dentist says yes', async () => {
    mocks.build.mockResolvedValue({ html: 'x', bytes: 1, hasFacePhotos: true });
    expect((await run()).kind).toBe('consent');
    expect(mocks.put).not.toHaveBeenCalled();
    expect((await run({ faceOk: true })).kind).toBe('done');
  });

  it('a page that is now too big is not sent', async () => {
    mocks.build.mockResolvedValue({ html: 'x', bytes: SHARE_MAX_BYTES, hasFacePhotos: false });
    expect((await run()).kind).toBe('too_large');
    expect(mocks.put).not.toHaveBeenCalled();
    mocks.build.mockResolvedValue({ html: 'x', bytes: 1, hasFacePhotos: false });
    mocks.put.mockRejectedValueOnce(new ShareCreateError('too_large'));
    expect((await run()).kind).toBe('too_large');
  });

  it('a link that has ended is forgotten on this device and reported', async () => {
    mocks.put.mockResolvedValue('gone');
    expect((await run()).kind).toBe('gone');
    expect(await loadShares(caseId)).toEqual([]);
  });

  it('pictures that cannot be made ready stop it before the page is built; a network failure throws', async () => {
    mocks.fullPhotos.mockRejectedValueOnce(new Error('no photos'));
    expect((await run()).kind).toBe('photos');
    expect(mocks.build).not.toHaveBeenCalled();
    mocks.put.mockRejectedValueOnce(new Error('offline'));
    await expect(run()).rejects.toThrow('offline');
  });
});
