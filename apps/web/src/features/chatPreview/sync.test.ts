import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { getCase, saveCase } from '@/features/cases/repo';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord, PhotoRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({
  putPreview: vi.fn(async () => ({ hasImage: true })),
  render: vi.fn(async (_input: unknown) => ({ blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), usedPhoto: false })),
  ensureFullPhotos: vi.fn(async () => undefined),
}));
vi.mock('./api', () => ({ putPreview: mocks.putPreview, deletePreview: vi.fn() }));
vi.mock('./render', async (orig) => ({ ...(await orig<typeof import('./render')>()), renderPreviewJpeg: mocks.render }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensureFullPhotos }));

import { commitPreviewPhoto, sendPreview } from './sync';

const sp = getSpecialty('ortho');
const cats = photoCategoriesFor(sp);
const mouthCat = cats.find((c) => c.kind === 'intra')!.id;
const faceCat = cats.find((c) => c.kind === 'face')!.id;
const rec = (id: string, category: string, extra: Partial<PhotoRecord> = {}) => ({ id, caseId: 'c', name: id, category, order: 0, cover: false, w: 4, h: 3, blob: new Blob([id]), thumb: new Blob([id]), mime: 'image/jpeg', createdAt: 1, ...extra }) as PhotoRecord;

let userId = '';
let n = 0;
let c: CaseRecord;
beforeEach(async () => {
  userId = `chat-preview-sync-${++n}`;
  await openUserDb(userId);
  const f = fixtureCase('ortho', { photoCount: 1 });
  c = { ...f.c, casetype: 'Non-extraction case', doctor: 'Yousef Samy Abbas', patient: { ...f.c.patient, name: 'Mona Hassan Ali', phone: '+201012345678' } };
  Object.values(mocks).forEach((m) => m.mockClear());
  mocks.putPreview.mockImplementation(async () => ({ hasImage: true }));
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(userId);
});

const sentBody = () => (mocks.putPreview.mock.calls[0] as unknown as [string, string, Record<string, unknown>])[2];

describe('sending the card of a link', () => {
  it('sends the words and the drawn card for a share link: its kind and id, the dentist\'s words, no patient name', async () => {
    const r = await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: false, photos: [] });
    expect(r).toBe('sent');
    expect(mocks.putPreview).toHaveBeenCalledWith('share', 'SHAREIDSHAREID01', expect.objectContaining({ title: 'Orthodontics · Non-extraction case', lang: 'en', card: 'ortho', by: 'Dr. Yousef Samy Abbas' }));
    const body = sentBody();
    expect(typeof body.image).toBe('string');
    expect(atob(body.image as string).charCodeAt(0)).toBe(0xff); // a JPEG, as base64
    const all = JSON.stringify({ ...body, image: undefined });
    for (const secret of ['Mona', 'Hassan', 'Ali', '1012345678']) expect(all, secret).not.toContain(secret);
    expect(mocks.render.mock.calls[0]![0]).toMatchObject({ kind: 'share', lang: 'en', card: 'ortho', photo: null });
  });

  it('the first name goes in only when the dentist\'s switch is on', async () => {
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: true, photos: [] });
    expect(sentBody().title).toBe('Mona · Non-extraction case · Orthodontics');
    expect(JSON.stringify(sentBody())).not.toContain('Hassan');
  });

  it('draws the card from the dentist\'s photo only when the case has the patient\'s agreement on record', async () => {
    const photos = [rec('mouth', mouthCat), rec('face', faceCat)];
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: false, photos });
    expect(mocks.render.mock.calls[0]![0]).toMatchObject({ photo: null }); // no agreement, no photo
    mocks.render.mockClear();
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c: { ...c, previewPhoto: { id: 'mouth', at: 5 } }, sp, showName: false, photos });
    expect((mocks.render.mock.calls[0]![0] as { photo: Blob }).photo).toBe(photos[0]!.blob);
    mocks.render.mockClear();
    // a face photo may be drawn too (the owner's decision), still only with the agreement on record
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c: { ...c, previewPhoto: { id: 'face', at: 5 } }, sp, showName: false, photos });
    expect((mocks.render.mock.calls[0]![0] as { photo: Blob }).photo).toBe(photos[1]!.blob);
  });

  it('the dialog\'s choice (not yet saved on the case) wins; `null` means no photo', async () => {
    const photos = [rec('mouth', mouthCat)];
    await sendPreview({ kind: 'patient', id: 'PAGEIDPAGEIDPAGE', c: { ...c, previewPhoto: { id: 'mouth', at: 5 } }, sp, showName: false, photos, choice: null });
    expect(mocks.render.mock.calls[0]![0]).toMatchObject({ photo: null });
    mocks.render.mockClear();
    await sendPreview({ kind: 'patient', id: 'PAGEIDPAGEIDPAGE', c, sp, showName: false, photos, choice: { id: 'mouth', at: 9 } });
    expect((mocks.render.mock.calls[0]![0] as { photo: Blob }).photo).toBe(photos[0]!.blob);
  });

  it('a photo restored from Drive with only its small picture is fetched in full first', async () => {
    const photos = [rec('mouth', mouthCat, { pending: true })];
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c: { ...c, previewPhoto: { id: 'mouth', at: 5 } }, sp, showName: false, photos });
    expect(mocks.ensureFullPhotos).toHaveBeenCalledWith(c.id, { photoIds: ['mouth'] });
  });

  it('a patient page card follows the case\'s language', async () => {
    await sendPreview({ kind: 'patient', id: 'PAGEIDPAGEIDPAGE', c: { ...c, doctor: 'يوسف سامي عباس', output: { ...c.output, lang: 'ar' } }, sp, showName: false, photos: [] });
    expect(mocks.putPreview).toHaveBeenCalledWith('patient', 'PAGEIDPAGEIDPAGE', expect.objectContaining({ lang: 'ar', title: 'رحلة علاجك · د. يوسف سامي عباس' }));
  });

  it('never throws: a place that cannot draw sends the words alone, a refusal says "gone" for a 404 and "failed" for the rest', async () => {
    mocks.render.mockRejectedValueOnce(new Error('canvas_unavailable'));
    expect(await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: false, photos: [] })).toBe('sent');
    expect('image' in sentBody()).toBe(false); // the picture the link already has stays
    mocks.putPreview.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 404 }));
    expect(await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: false, photos: [] })).toBe('gone');
    mocks.putPreview.mockRejectedValueOnce(new TypeError('offline'));
    expect(await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c, sp, showName: false, photos: [] })).toBe('failed');
  });

  it('a saved choice that no longer holds is taken off the case', async () => {
    await saveCase({ ...c, previewPhoto: { id: 'deleted-photo', at: 5 } });
    await sendPreview({ kind: 'share', id: 'SHAREIDSHAREID01', c: { ...c, previewPhoto: { id: 'deleted-photo', at: 5 } }, sp, showName: false, photos: [] });
    expect((await getCase(c.id))!.previewPhoto).toBeUndefined();
    expect(mocks.render.mock.calls[0]![0]).toMatchObject({ photo: null });
  });
});

describe('keeping the choice on the case', () => {
  it('saves it on the stored case and takes it away again', async () => {
    await saveCase(c);
    await commitPreviewPhoto(c.id, { id: 'mouth', at: 123 });
    expect((await getCase(c.id))!.previewPhoto).toEqual({ id: 'mouth', at: 123 });
    await commitPreviewPhoto(c.id, null);
    expect((await getCase(c.id))!.previewPhoto).toBeUndefined();
  });

  it('with the case open in the editor the editor\'s copy changes, and it is not an undo step', async () => {
    await saveCase(c);
    useEditor.setState({ c: structuredClone(c), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
    await commitPreviewPhoto(c.id, { id: 'mouth', at: 123 });
    expect(useEditor.getState().c!.previewPhoto).toEqual({ id: 'mouth', at: 123 });
    expect(useEditor.getState().past).toHaveLength(0);
    expect((await getCase(c.id))!.previewPhoto).toEqual({ id: 'mouth', at: 123 });
    // an undo never takes the patient's agreement back, and never brings an old one back
    useEditor.getState().update((d) => void (d.casetype = 'Edited'));
    useEditor.getState().undo();
    expect(useEditor.getState().c!.previewPhoto).toEqual({ id: 'mouth', at: 123 });
  });

  it('a copy of the case never carries the patient\'s agreement', async () => {
    const { duplicateCase } = await import('@/features/cases/repo');
    await saveCase({ ...c, previewPhoto: { id: 'mouth', at: 5 } });
    const copyId = await duplicateCase(c.id);
    expect(copyId).not.toBeNull();
    expect((await getCase(copyId!))!.previewPhoto).toBeUndefined();
  });
});
