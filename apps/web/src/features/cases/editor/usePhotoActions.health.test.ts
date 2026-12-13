import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import type { PhotoRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { removePhoto } from './usePhotoActions';

const h = vi.hoisted(() => ({ deletePhoto: vi.fn(), restorePhoto: vi.fn(), toast: vi.fn() }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), deletePhoto: h.deletePhoto, restorePhoto: h.restorePhoto }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: h.toast }));

const photo = { id: 'p1', caseId: 'c1', name: 'p1.jpg', category: 'extraoral', order: 0, cover: false, w: 1, h: 1, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1 } as PhotoRecord;
const t = i18n.t.bind(i18n);

beforeEach(async () => {
  await i18n.changeLanguage('en');
  Object.values(h).forEach((f) => f.mockReset());
  const c = { ...blankCase(getSpecialty('endo')), id: 'c1', heroId: 'p1', beforeIds: ['p1'], afterIds: [] };
  useEditor.setState({ c, photos: [photo], refreshPhotos: vi.fn().mockResolvedValue(undefined) });
});
afterEach(() => {
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
});

describe('deleting a photo from the editor', () => {
  it('while pictures cannot be opened: nothing is deleted, nothing about the case changes, and the dentist is told why', async () => {
    h.deletePhoto.mockRejectedValue(new PicturesUnreadableError(['p1']));
    await removePhoto(photo, t);
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.toast.mock.calls[0]![0]).toBe('Pictures cannot be opened on this device right now, so nothing can be deleted safely. Try again in a moment.');
    expect(h.toast.mock.calls[0]![1]).toMatchObject({ tone: 'error' });
    expect(h.toast.mock.calls[0]![1].action).toBeUndefined();
    const c = useEditor.getState().c!;
    expect(c.heroId).toBe('p1');
    expect(c.beforeIds).toEqual(['p1']);
  });

  it('says it in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    h.deletePhoto.mockRejectedValue(new PicturesUnreadableError(['p1']));
    await removePhoto(photo, i18n.t.bind(i18n));
    expect(h.toast.mock.calls[0]![0]).toContain('لا يمكن فتح الصور على هذا الجهاز الآن');
  });

  it('any other failure is not hidden behind that message', async () => {
    h.deletePhoto.mockRejectedValue(new Error('disk full'));
    await expect(removePhoto(photo, t)).rejects.toThrow('disk full');
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('when the pictures can be read: removed as before, with an Undo that brings the photo and its roles back', async () => {
    h.deletePhoto.mockResolvedValue(undefined);
    h.restorePhoto.mockResolvedValue(undefined);
    await removePhoto(photo, t);
    expect(useEditor.getState().c!.heroId).toBeNull();
    expect(useEditor.getState().c!.beforeIds).toEqual([]);
    expect(h.toast.mock.calls[0]![0]).toBe('Photo removed');
    await h.toast.mock.calls[0]![1].action.run();
    expect(h.restorePhoto).toHaveBeenCalledWith(photo);
    expect(useEditor.getState().c!.heroId).toBe('p1');
    expect(useEditor.getState().c!.beforeIds).toEqual(['p1']);
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
});

describe('Undo that cannot work', () => {
  it('says plainly that the photo could not be brought back because pictures cannot be opened', async () => {
    h.deletePhoto.mockResolvedValue(undefined);
    h.restorePhoto.mockRejectedValue(new PicturesUnreadableError(['p1']));
    await removePhoto(photo, t);
    const undo = h.toast.mock.calls[0]![1].action.run as () => Promise<void>;
    h.toast.mockClear();
    await undo();
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.toast.mock.calls[0]![0]).toBe('The photo could not be brought back, because pictures cannot be opened on this device right now.');
    expect(h.toast.mock.calls[0]![1]).toMatchObject({ tone: 'error' });
    // The roles are not put back for a photo that is not there.
    expect(useEditor.getState().c!.heroId).toBeNull();
  });

  it('says so for any other failure too, never silently', async () => {
    h.deletePhoto.mockResolvedValue(undefined);
    h.restorePhoto.mockRejectedValue(new Error('QuotaExceededError'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await removePhoto(photo, t);
    const undo = h.toast.mock.calls[0]![1].action.run as () => Promise<void>;
    h.toast.mockClear();
    await undo();
    expect(h.toast.mock.calls[0]![0]).toBe('The photo could not be brought back. Something went wrong.');
    expect(h.toast.mock.calls[0]![1]).toMatchObject({ tone: 'error' });
  });
});
