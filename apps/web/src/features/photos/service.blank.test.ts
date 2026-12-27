import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { toast } from '@/ui/overlays';
import { hashBlob } from './dhash';
import { processInBackground } from './pipeline';
import { addPhotos } from './service';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));
vi.mock('./pipeline', () => ({ processInBackground: vi.fn() }));
vi.mock('./sorter/faceDetect', () => ({ faceCheck: () => ({ check: async () => null, warm: () => undefined }) }));
vi.mock('./sorter/embedPhoto', () => ({ photoEmbedder: () => ({ embed: async () => null, warm: () => undefined }) }));
vi.mock('./sorter/share', () => ({ loadSharedModel: async () => null, enqueueExample: async () => false }));
vi.mock('./dhash', async (orig) => ({ ...(await orig<typeof import('./dhash')>()), hashBlob: vi.fn(async () => 'abcdefabcdefabcd') }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: vi.fn() }));

/** A JPEG header (start marker + frame header) the size can be read from, standing in for the dentist's file. */
function jpeg(name: string, w: number, h: number): File {
  const b = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  return new File([b as BlobPart], name, { type: 'image/jpeg' });
}

const made = (tag: string) => ({ blob: { full: tag } as unknown as Blob, thumb: { thumb: tag } as unknown as Blob, mime: 'image/jpeg', w: 100, h: 80, stats: null, features: [1, 2, 3] });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `photo-blank-${++n}`;
  await openUserDb(userId);
  vi.mocked(toast).mockClear();
  vi.mocked(hashBlob).mockClear();
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

async function newCase() {
  const c = blankCase(getSpecialty('endo'));
  await db.cases.put(c);
  return c;
}

describe('a photo that came out empty on this device is never saved empty', () => {
  it('the original file is kept as the photo and its thumbnail, with its own size, and the dentist is told once', async () => {
    const c = await newCase();
    const good = jpeg('IMG-good.jpg', 4000, 3000);
    const empty = jpeg('IMG-20261223-WA0077.jpg', 1200, 1600);
    vi.mocked(processInBackground).mockImplementation(async (f) => {
      if ((f as File).name === empty.name) throw new Error('blank-picture');
      return made('good');
    });
    const out = await addPhotos(c.id, 'endo', photoCategoriesFor(getSpecialty('endo')), [good, empty]);
    expect(out).toHaveLength(2);
    // (the record handed back: the test database does not keep Blob objects as they are)
    const kept = out.find((p) => p.name === empty.name)!;
    expect(kept.blob).toBe(empty);
    expect(kept.thumb).toBe(empty);
    expect(kept.mime).toBe('image/jpeg');
    expect(await db.photos.get(kept.id)).toBeTruthy();
    expect([kept.w, kept.h]).toEqual([1200, 1600]);
    // no fingerprint for it (drawn empty here, it would match every other empty picture); the good one still has one
    expect(kept.hash).toBeUndefined();
    expect((await db.photos.where('caseId').equals(c.id).toArray()).find((p) => p.name === good.name)!.hash).toBe('abcdefabcdefabcd');
    expect(toast).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast).mock.calls[0]![0])).toMatch(/original files were kept/);
  });

  it('a photo added for a treatment step keeps its category when it is kept as it is', async () => {
    const c = await newCase();
    vi.mocked(processInBackground).mockRejectedValue(new Error('blank-picture'));
    const [rec] = await addPhotos(c.id, 'endo', photoCategoriesFor(getSpecialty('endo')), [jpeg('step.jpg', 800, 600)], undefined, { category: 'steps' });
    expect(rec!.category).toBe('steps');
  });

  it('a photo whose image worker stopped (a device out of memory) is kept as it is, not dropped', async () => {
    const c = await newCase();
    vi.mocked(processInBackground).mockRejectedValue(new Error('The image worker stopped'));
    const f = jpeg('IMG-big.jpg', 4000, 3000);
    const [rec] = await addPhotos(c.id, 'endo', photoCategoriesFor(getSpecialty('endo')), [f]);
    expect(rec!.blob).toBe(f);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('any other failure still skips the photo as before, and says nothing about originals', async () => {
    const c = await newCase();
    vi.mocked(processInBackground).mockRejectedValue(new Error('Cannot decode image'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await addPhotos(c.id, 'endo', photoCategoriesFor(getSpecialty('endo')), [jpeg('x.jpg', 10, 10)]);
    expect(out).toHaveLength(0);
    expect(toast).not.toHaveBeenCalled();
  });

  it('no message when every photo came out fine', async () => {
    const c = await newCase();
    vi.mocked(processInBackground).mockResolvedValue(made('ok'));
    await addPhotos(c.id, 'endo', photoCategoriesFor(getSpecialty('endo')), [jpeg('a.jpg', 10, 10)]);
    expect(toast).not.toHaveBeenCalled();
  });
});
