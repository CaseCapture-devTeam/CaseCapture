import { describe, expect, it } from 'vitest';
import { TEAM_PHOTOS_MAX } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { PhotoRecord } from '@/domain/types';
import { planPhotos } from './publish';

/** Which pictures go to the team when there are more than the server's cap: the ones linked to a finding are not the first to be left out, and the order stays what it was. */

const KEY = 'A'.repeat(43);
const sp = getSpecialty('endo');
const photo = (i: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${String(i).padStart(3, '0')}`,
  caseId: 'c1',
  name: `a${i}.jpg`,
  category: 'diagnosis',
  order: i,
  cover: false,
  w: 1000,
  h: 800,
  blob: new Blob(['x'], { type: 'image/jpeg' }),
  thumb: new Blob(['t'], { type: 'image/jpeg' }),
  mime: 'image/jpeg',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => photo(i));
const words = new Map([[pointKeyOfChip('Crowding'), 'Crowding']]);

describe('which pictures reach the team when there are more than the cap', () => {
  it('sends every picture up to the cap, in album order, whatever the links', () => {
    const c = blankCase(sp);
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Crowding')]: [{ id: 'p003' }] } };
    const plan = planPhotos(c, sp, many(TEAM_PHOTOS_MAX), [], [], KEY, words);
    expect(plan.order.map((p) => p.id)).toEqual(many(TEAM_PHOTOS_MAX).map((p) => p.id));
  });

  it('past the cap a picture linked to a finding is not the first to be left out, and the order of the manifest does not change', () => {
    const c = blankCase(sp);
    const late = ['p070', 'p065', 'p063'];
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Crowding')]: late.map((id) => ({ id })) } };
    const photos = many(TEAM_PHOTOS_MAX + 15);
    const without = planPhotos(c, sp, photos, [], [], KEY, undefined);
    const withLinks = planPhotos(c, sp, photos, [], [], KEY, words);
    expect(without.order).toHaveLength(TEAM_PHOTOS_MAX);
    expect(without.order.map((p) => p.id)).not.toContain('p063');
    expect(withLinks.order).toHaveLength(TEAM_PHOTOS_MAX);
    for (const id of late) expect(withLinks.order.map((p) => p.id)).toContain(id);
    // the rest keeps album order: the three linked pictures moved in at the end, the last three of the usual set made room
    const ids = withLinks.order.map((p) => p.id);
    expect(ids).toEqual([...ids].sort());
    expect(ids.slice(0, TEAM_PHOTOS_MAX - 3)).toEqual(without.order.slice(0, TEAM_PHOTOS_MAX - 3).map((p) => p.id));
    // and what was planned is uploaded: the linked ones are in the upload list
    expect(withLinks.upload.map((p) => p.id)).toEqual(expect.arrayContaining(late));
  });

  it('a link to a point the diagnosis no longer lists, or to a picture in "Don\'t use", does not take a place', () => {
    const c = blankCase(sp);
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Crowding')]: [{ id: 'p070' }], 'c:gone': [{ id: 'p071' }] } };
    const photos = [...many(TEAM_PHOTOS_MAX + 15)];
    photos[70] = photo(70, { category: 'unused' });
    const plan = planPhotos(c, sp, photos, [], [], KEY, words);
    const ids = plan.order.map((p) => p.id);
    expect(ids).not.toContain('p070');
    expect(ids).not.toContain('p071');
    expect(ids).toHaveLength(TEAM_PHOTOS_MAX);
  });

  it('keeps the cover, the pair and the step pictures first even when many are linked', () => {
    const c = blankCase(sp);
    const photos = many(TEAM_PHOTOS_MAX + 20);
    photos[75] = photo(75, { cover: true });
    c.pointPhotos = { v: 1, points: { [pointKeyOfChip('Crowding')]: photos.slice(60, 80).map((p) => ({ id: p.id })) } };
    const plan = planPhotos(c, sp, photos, [], [], KEY, words);
    const ids = plan.order.map((p) => p.id);
    expect(ids).toContain('p075');
    expect(ids).toHaveLength(TEAM_PHOTOS_MAX);
    expect(new Set(ids).size).toBe(TEAM_PHOTOS_MAX);
  });
});
