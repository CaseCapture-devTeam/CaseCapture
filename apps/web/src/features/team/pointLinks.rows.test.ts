import { describe, expect, it } from 'vitest';
import type { PointPhotos } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { linkedLocalIds, sharedPointPhotos, withRows } from './pointLinks';

const K = (id: string) => `i:teeth|${id}`;
const links = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const W46 = 'Caries · deep: 46';
const W47 = 'Caries · deep: 47';
const rows = [
  { id: 'caries.deep@46', option: 'caries.deep', teeth: ['46'] },
  { id: 'caries.deep@47', option: 'caries.deep', teeth: ['47'] },
];
const words = () =>
  withRows(
    new Map([
      [K('caries.deep@46'), W46],
      [K('caries.deep@47'), W47],
    ]),
    rows,
  );
const idOf = new Map([['a', 'A'], ['b', 'B'], ['c', 'C']]);
const bodyWords = new Set([chipKey(W46), chipKey(W47)]);

describe('the photos of the rows of an option reach colleagues row by row', () => {
  it('each row\'s photos go to the words of that row', () => {
    const out = sharedPointPhotos(links({ [K('caries.deep@46')]: [{ id: 'a' }], [K('caries.deep@47')]: [{ id: 'b' }, { id: 'c' }] }), words(), idOf, bodyWords)!;
    expect(out.points).toEqual({ [pointKeyOfChip(W46)]: [{ id: 'A' }], [pointKeyOfChip(W47)]: [{ id: 'B' }, { id: 'C' }] });
  });

  it('the links an older case left under the option\'s one row are carried first: a photo of a tooth to that tooth, a photo of none to the first row', () => {
    const old = links({ [K('caries.deep')]: [{ id: 'a', t: '47' }, { id: 'b' }] });
    const out = sharedPointPhotos(old, words(), idOf, bodyWords)!;
    expect(out.points).toEqual({ [pointKeyOfChip(W46)]: [{ id: 'B' }], [pointKeyOfChip(W47)]: [{ id: 'A', t: '47' }] });
    // the pictures that reach colleagues are the same ones
    expect(linkedLocalIds(old, words()).sort()).toEqual(['a', 'b']);
  });

  it('a plain map of words (no rows known) reads the links exactly as it always did', () => {
    const plain = new Map([[K('caries.deep'), 'Caries · deep: 46, 47']]);
    const out = sharedPointPhotos(links({ [K('caries.deep')]: [{ id: 'a' }] }), plain, idOf, new Set([chipKey('Caries · deep: 46, 47')]))!;
    expect(out.points).toEqual({ [pointKeyOfChip('Caries · deep: 46, 47')]: [{ id: 'A' }] });
  });
});
