import { describe, expect, it } from 'vitest';
import type { PhotoRecord } from '@/domain/types';
import { beforeAfterPhotos, buildPreviewContext } from './context';
import { fixtureCase } from './preview/fixtures';

/** The before / after of the files: what the dentist chose (a confirmed pair is exactly that), else the photos placed at the start and at the end, else the old guess. */

const photo = (id: string, category: string, order: number, phase?: PhotoRecord['phase']): PhotoRecord =>
  ({ id, caseId: 'c', name: `${id}.jpg`, category, order, cover: false, w: 4, h: 3, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, ...(phase ? { phase } : {}) }) as PhotoRecord;

const pairOfCase = (opts: { before?: string[]; after?: string[]; photos: PhotoRecord[] }) => {
  const f = fixtureCase('ortho');
  f.c.beforeIds = opts.before ?? [];
  f.c.afterIds = opts.after ?? [];
  const ctx = buildPreviewContext(f.c, f.sp, opts.photos);
  const r = beforeAfterPhotos(ctx);
  return { before: r.before.map((p) => p.id), after: r.after.map((p) => p.id) };
};

describe('the before and after of the files', () => {
  const placed = [photo('i', 'intraoral', 0, 's'), photo('e', 'extraoral', 1, 's'), photo('fin', 'final', 2, 'f'), photo('e2', 'extraoral', 3, 'f')];

  it('uses the confirmed pairs (the chosen before and after photos) first', () => {
    expect(pairOfCase({ before: ['i'], after: ['fin'], photos: placed })).toEqual({ before: ['i'], after: ['fin'] });
  });

  it('with nothing chosen: the start photo of the lead view and the final photo of the same view', () => {
    // a face photo leads; its partner is the final photo in the same category, not the first photo of the "final result" category
    expect(pairOfCase({ photos: placed })).toEqual({ before: ['e'], after: ['e2'] });
  });

  it('a chosen before photo keeps its own view\'s final photo as the after photo', () => {
    expect(pairOfCase({ before: ['i'], photos: [...placed, photo('i2', 'intraoral', 4, 'f')] })).toEqual({ before: ['i'], after: ['i2'] });
  });

  it('with photos that have no place the old guess is unchanged (first face photo, first final-result photo)', () => {
    expect(pairOfCase({ photos: [photo('i', 'intraoral', 0), photo('e', 'extraoral', 1), photo('fin', 'final', 2)] })).toEqual({ before: ['e'], after: ['fin'] });
  });

  it('a start photo with no final photo of its view falls back to the final-result category for the after photo', () => {
    expect(pairOfCase({ photos: [photo('e', 'extraoral', 0, 's'), photo('fin', 'final', 1)] })).toEqual({ before: ['e'], after: ['fin'] });
  });
});
