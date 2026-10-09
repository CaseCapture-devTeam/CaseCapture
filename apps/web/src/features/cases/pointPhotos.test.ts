// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import {
  PHOTO_POINTS_MAX, POINT_PHOTOS_MAX, addPointPhoto, carryPointRename, hasPointPhotos, isEmptyPointPhotos, parsePointPhotos, photosOfPoint, pointKeyOfChip, pointKeyOfItem,
  pointPhotoRoom, pointPhotosForNewSpecialty, pointsOfPhoto, remapPointPhotos, removePointPhoto, setPhotoPoints, setPointPhotos, unlinkPointPhoto, writePointPhotos,
} from './pointPhotos';
import { soleTooth } from './diagnosisPoints';

const pp = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });

describe('point keys', () => {
  it('a record item is i:<tool>|<id>, typed words are c:<chipKey> (case and spaces ignored)', () => {
    expect(pointKeyOfItem({ tool: 'teeth', id: 'caries.deep' })).toBe('i:teeth|caries.deep');
    expect(pointKeyOfChip('  Bruxism ')).toBe('c:bruxism');
    expect(pointKeyOfChip('BRUXISM')).toBe(pointKeyOfChip('bruxism'));
  });
  it('an old wording of a renamed suggestion is the same point as the new one', () => {
    expect(pointKeyOfChip('STOP-BANG ≥ 3')).toBe(pointKeyOfChip('OSA risk factors ≥ 3'));
  });
});

describe('parsePointPhotos', () => {
  it('is undefined for anything that is not a v1 object', () => {
    for (const bad of [undefined, null, 5, 'x', [], {}, { v: 2, points: {} }, { points: {} }]) expect(parsePointPhotos(bad)).toBeUndefined();
  });
  it('keeps what is usable and drops the rest', () => {
    const got = parsePointPhotos({
      v: 1,
      points: {
        'i:teeth|caries.deep': [{ id: 'a1', t: '47' }, { id: 'a1' }, { id: '' }, { id: 'x'.repeat(13) }, { id: 'a2', t: '99' }, null, 5, { id: 7 }],
        'c:bruxism': [{ id: 'a1' }],
        'nokey': [{ id: 'a9' }],
        'i:': [{ id: 'a9' }],
        'c:ok': 'not a list',
        'c:empty': [],
      },
    });
    expect(got).toEqual({ v: 1, points: { 'i:teeth|caries.deep': [{ id: 'a1', t: '47' }, { id: 'a2' }], 'c:bruxism': [{ id: 'a1' }] } });
  });
  it('an empty or damaged points field is a valid, empty value', () => {
    expect(parsePointPhotos({ v: 1 })).toEqual({ v: 1, points: {} });
    expect(parsePointPhotos({ v: 1, points: 'x' })).toEqual({ v: 1, points: {} });
    expect(isEmptyPointPhotos(parsePointPhotos({ v: 1 }))).toBe(true);
  });
  it('holds at most 40 photos per point and puts a photo on at most 8 points (the first ones stored)', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ id: `p${i}` }));
    expect(parsePointPhotos({ v: 1, points: { 'c:a': many } })!.points['c:a']).toHaveLength(POINT_PHOTOS_MAX);
    const points = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`c:k${i}`, [{ id: 'same' }]]));
    const got = parsePointPhotos({ v: 1, points })!;
    expect(Object.keys(got.points)).toHaveLength(PHOTO_POINTS_MAX);
  });
  it('returns a fresh object, never the one it was given', () => {
    const raw = pp({ 'c:a': [{ id: 'a1' }] });
    const got = parsePointPhotos(raw)!;
    got.points['c:a']!.push({ id: 'zz' });
    expect(raw.points['c:a']).toHaveLength(1);
  });
});

describe('writing', () => {
  it('addPointPhoto puts a photo on a point, with the tooth when there is one', () => {
    const a = addPointPhoto(undefined, 'i:teeth|caries.deep', 'a1', '47');
    expect(a).toEqual(pp({ 'i:teeth|caries.deep': [{ id: 'a1', t: '47' }] }));
    const b = addPointPhoto(a, 'i:teeth|caries.deep', 'a2');
    expect(photosOfPoint(b, 'i:teeth|caries.deep')).toEqual([{ id: 'a1', t: '47' }, { id: 'a2' }]);
  });
  it('a photo can be on several points, and pointsOfPhoto says which', () => {
    let d = addPointPhoto(undefined, 'c:a', 'a1');
    d = addPointPhoto(d, 'i:teeth|missing', 'a1');
    expect(pointsOfPhoto(d, 'a1')).toEqual(['c:a', 'i:teeth|missing']);
    expect(pointsOfPhoto(d, 'zz')).toEqual([]);
  });
  it('adding a photo that is already there only changes its tooth (a given tooth wins, none keeps it)', () => {
    let d = addPointPhoto(undefined, 'c:a', 'a1', '47');
    d = addPointPhoto(d, 'c:a', 'a1');
    expect(photosOfPoint(d, 'c:a')).toEqual([{ id: 'a1', t: '47' }]);
    d = addPointPhoto(d, 'c:a', 'a1', '46');
    expect(photosOfPoint(d, 'c:a')).toEqual([{ id: 'a1', t: '46' }]);
  });
  it('ignores a damaged key, id or tooth', () => {
    expect(addPointPhoto(undefined, 'nope', 'a1')).toEqual(pp({}));
    expect(addPointPhoto(undefined, 'c:a', '')).toEqual(pp({}));
    expect(addPointPhoto(undefined, 'c:a', 'a1', '99')).toEqual(pp({ 'c:a': [{ id: 'a1' }] }));
  });
  it('refuses the 41st photo on a point and the 9th point of a photo, and says why', () => {
    let d: PointPhotos | undefined;
    for (let i = 0; i < POINT_PHOTOS_MAX; i++) d = addPointPhoto(d, 'c:a', `p${i}`);
    expect(pointPhotoRoom(d, 'c:a', 'extra')).toBe('pointFull');
    expect(pointPhotoRoom(d, 'c:a', 'p3')).toBe('ok');
    expect(photosOfPoint(addPointPhoto(d, 'c:a', 'extra'), 'c:a')).toHaveLength(POINT_PHOTOS_MAX);
    let e: PointPhotos | undefined;
    for (let i = 0; i < PHOTO_POINTS_MAX; i++) e = addPointPhoto(e, `c:k${i}`, 'a1');
    expect(pointPhotoRoom(e, 'c:another', 'a1')).toBe('photoFull');
    expect(pointsOfPhoto(addPointPhoto(e, 'c:another', 'a1'), 'a1')).toHaveLength(PHOTO_POINTS_MAX);
  });
  it('removePointPhoto takes one link off and drops an emptied point', () => {
    let d = addPointPhoto(addPointPhoto(undefined, 'c:a', 'a1'), 'c:a', 'a2');
    d = removePointPhoto(d, 'c:a', 'a1');
    expect(photosOfPoint(d, 'c:a')).toEqual([{ id: 'a2' }]);
    d = removePointPhoto(d, 'c:a', 'a2');
    expect(d).toEqual(pp({}));
  });
  it('unlinkPointPhoto takes a photo off every point (deleted, or moved to Don\'t use)', () => {
    let d = addPointPhoto(addPointPhoto(addPointPhoto(undefined, 'c:a', 'a1'), 'c:b', 'a1'), 'c:b', 'a2');
    d = unlinkPointPhoto(d, 'a1');
    expect(d).toEqual(pp({ 'c:b': [{ id: 'a2' }] }));
  });
  it('setPointPhotos replaces the photos of one point, keeping the tooth of those that stay', () => {
    let d = setPointPhotos(undefined, 'c:a', ['a1', 'a2'], '47');
    d = setPointPhotos(d, 'c:a', ['a2', 'a3'], '46');
    expect(photosOfPoint(d, 'c:a')).toEqual([{ id: 'a2', t: '47' }, { id: 'a3', t: '46' }]);
    expect(setPointPhotos(d, 'c:a', [])).toEqual(pp({}));
  });
  it('setPointPhotos leaves out a photo that is already on 8 other points', () => {
    let d: PointPhotos | undefined;
    for (let i = 0; i < PHOTO_POINTS_MAX; i++) d = addPointPhoto(d, `c:k${i}`, 'busy');
    expect(photosOfPoint(setPointPhotos(d, 'c:new', ['busy', 'free']), 'c:new')).toEqual([{ id: 'free' }]);
  });
  it('setPhotoPoints replaces the points of one photo: the new ones get the tooth, the kept ones keep theirs', () => {
    let d = addPointPhoto(addPointPhoto(undefined, 'c:a', 'a1', '47'), 'c:b', 'a1');
    d = setPhotoPoints(d, 'a1', ['c:a', 'c:c'], '36');
    expect(pointsOfPhoto(d, 'a1')).toEqual(['c:a', 'c:c']);
    expect(photosOfPoint(d, 'c:a')).toEqual([{ id: 'a1', t: '47' }]);
    expect(photosOfPoint(d, 'c:c')).toEqual([{ id: 'a1', t: '36' }]);
    expect(pointsOfPhoto(setPhotoPoints(d, 'a1', []), 'a1')).toEqual([]);
  });
  it('setPhotoPoints keeps at most 8 points for a photo', () => {
    const keys = Array.from({ length: 12 }, (_, i) => `c:k${i}`);
    expect(pointsOfPhoto(setPhotoPoints(undefined, 'a1', keys), 'a1')).toEqual(keys.slice(0, PHOTO_POINTS_MAX));
  });
  it('functions never change what they were given', () => {
    const base = pp({ 'c:a': [{ id: 'a1' }] });
    const copy = JSON.parse(JSON.stringify(base));
    addPointPhoto(base, 'c:a', 'a2');
    removePointPhoto(base, 'c:a', 'a1');
    unlinkPointPhoto(base, 'a1');
    setPointPhotos(base, 'c:a', []);
    carryPointRename(base, 'a', 'b');
    expect(base).toEqual(copy);
  });
});

describe('a typed chip renamed', () => {
  it('its photos go with it, ignoring case', () => {
    const d = carryPointRename(addPointPhoto(undefined, 'c:bruxism', 'a1'), 'Bruxism', 'Night bruxism');
    expect(d).toEqual(pp({ 'c:night bruxism': [{ id: 'a1' }] }));
  });
  it('when the new words already have photos the old ones are added after them, without duplicates', () => {
    let d = addPointPhoto(addPointPhoto(undefined, 'c:old', 'a1'), 'c:old', 'a2');
    d = addPointPhoto(d, 'c:new', 'a2');
    d = addPointPhoto(d, 'c:new', 'a3');
    expect(photosOfPoint(carryPointRename(d, 'old', 'new'), 'c:new').map((x) => x.id)).toEqual(['a2', 'a3', 'a1']);
  });
  it('the same words, or words with no photos, change nothing', () => {
    const d = addPointPhoto(undefined, 'c:a', 'a1');
    expect(carryPointRename(d, 'A', 'a ')).toEqual(d);
    expect(carryPointRename(d, 'zz', 'yy')).toEqual(d);
  });
  it('a point of a record is not moved by a rename of its chip', () => {
    const d = addPointPhoto(undefined, 'i:teeth|caries.deep', 'a1');
    expect(carryPointRename(d, 'Caries · deep: 47', 'Deep caries')).toEqual(d);
  });
});

describe('the other doors', () => {
  const both = pp({ 'i:teeth|missing': [{ id: 'a1', t: '36' }], 'c:bruxism': [{ id: 'a2' }] });
  it('change specialty drops the links of records and keeps the typed ones', () => {
    expect(pointPhotosForNewSpecialty(both)).toEqual(pp({ 'c:bruxism': [{ id: 'a2' }] }));
    expect(pointPhotosForNewSpecialty(pp({ 'i:teeth|missing': [{ id: 'a1' }] }))).toBeUndefined();
    expect(pointPhotosForNewSpecialty(undefined)).toBeUndefined();
  });
  it('duplicate points the links at the copies and drops a link whose photo was not copied', () => {
    const map = new Map([['a1', 'n1']]);
    expect(remapPointPhotos(both, map)).toEqual(pp({ 'i:teeth|missing': [{ id: 'n1', t: '36' }] }));
    expect(remapPointPhotos(both, new Map())).toBeUndefined();
    expect(remapPointPhotos(undefined, map)).toBeUndefined();
  });
  it('writePointPhotos sets the field, and removes it when nothing is linked', () => {
    const c: Pick<CaseRecord, 'pointPhotos'> = {};
    writePointPhotos(c, both);
    expect(hasPointPhotos(c)).toBe(true);
    writePointPhotos(c, pp({}));
    expect('pointPhotos' in c).toBe(false);
    writePointPhotos(c, undefined);
    expect(hasPointPhotos(c)).toBe(false);
  });
  it('soleTooth is the tooth of a point that has exactly one', () => {
    expect(soleTooth({ teeth: ['47'] })).toBe('47');
    expect(soleTooth({ teeth: ['47', '46'] })).toBeUndefined();
    expect(soleTooth({ teeth: [] })).toBeUndefined();
  });
});
