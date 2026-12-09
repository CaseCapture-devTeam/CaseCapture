// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoRecord } from '@/domain/types';

const listPhotos = vi.hoisted(() => vi.fn());
const ensureFullPhotos = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/cases/repo', () => ({ listPhotos }));
vi.mock('@/features/drive/fullPhotos', () => ({ ensureFullPhotos }));

import { loadFullPhotoBlob } from './cephPhotos';

const rec = (over: Partial<PhotoRecord> = {}): PhotoRecord =>
  ({ id: 'p1', caseId: 'c1', name: 'p1.jpg', category: 'ceph', order: 0, cover: false, w: 10, h: 10, blob: new Blob(['edited']), thumb: new Blob(['t']), mime: 'image/jpeg', createdAt: 1, ...over }) as PhotoRecord;

beforeEach(() => {
  listPhotos.mockReset();
  ensureFullPhotos.mockClear();
});

describe('loadFullPhotoBlob', () => {
  it('completes a restored photo first, then returns the un-edited original when there is one', async () => {
    const orig = new Blob(['original']);
    listPhotos.mockResolvedValue([rec({ orig })]);
    const out = await loadFullPhotoBlob('c1', rec());
    expect(ensureFullPhotos).toHaveBeenCalledWith('c1', { photoIds: ['p1'] });
    expect(out).toBe(orig);
  });

  it('returns the picture itself when it was never edited', async () => {
    const p = rec();
    listPhotos.mockResolvedValue([p]);
    expect(await loadFullPhotoBlob('c1', p)).toBe(p.blob);
  });

  it('falls back to the record it was given when the photo is not found in the case', async () => {
    const given = rec({ orig: new Blob(['given original']) });
    listPhotos.mockResolvedValue([]);
    expect(await loadFullPhotoBlob('c1', given)).toBe(given.orig);
  });

  it('passes on the error of a photo that cannot be completed', async () => {
    ensureFullPhotos.mockRejectedValueOnce(new Error('offline'));
    await expect(loadFullPhotoBlob('c1', rec())).rejects.toThrow('offline');
  });
});
