import { describe, expect, it } from 'vitest';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { defaultPhotoIds, hasFacePhoto, pairOf, selectablePhotos, suggestedPhotoIds } from './photos';

const meta = (id: string, category: string, order: number, cover = false) => ({ id, category, order, cover });

describe('which photos the patient page starts with', () => {
  it("is every photo the page may show, in the case's photo order", () => {
    const { c, sp } = fixtureCase('ortho');
    c.heroId = 'cover';
    c.beforeIds = ['b1', 'b2'];
    c.afterIds = ['a1'];
    const photos = [meta('x', 'intraoral', 0), meta('cover', 'intraoral', 1, true), meta('b1', 'extraoral', 2), meta('b2', 'extraoral', 3), meta('a1', 'final', 4), meta('y', 'opg', 5)];
    expect(defaultPhotoIds(c, sp, photos)).toEqual(['x', 'cover', 'b1', 'b2', 'a1', 'y']);
    // the short list (what a limit keeps first) is still the cover and the pair
    expect(suggestedPhotoIds(c, sp, photos)).toEqual(['cover', 'b1', 'a1']);
  });

  it('falls back to the first face / intra-oral photo and the first final photo for the pair when none was chosen', () => {
    const { c, sp } = fixtureCase('ortho');
    c.heroId = null;
    c.beforeIds = [];
    c.afterIds = [];
    const photos = [meta('i', 'intraoral', 0), meta('f', 'extraoral', 1), meta('r', 'final', 2), meta('r2', 'final', 3)];
    expect(pairOf(c, sp, photos)).toEqual({ before: 'f', after: 'r' });
    expect(suggestedPhotoIds(c, sp, photos)).toEqual(['f', 'r']);
    expect(defaultPhotoIds(c, sp, photos)).toEqual(['i', 'f', 'r', 'r2']);
  });

  it('never offers a photo from "Don\'t use" unless it is the cover or named', () => {
    const { c } = fixtureCase('ortho');
    c.heroId = 'named';
    c.beforeIds = [];
    c.afterIds = [];
    const photos = [meta('u', 'unused', 0), meta('named', 'unused', 1), meta('ok', 'intraoral', 2)];
    expect(selectablePhotos(c, photos).map((p) => p.id)).toEqual(['named', 'ok']);
    expect(defaultPhotoIds(c, fixtureCase('ortho').sp, photos)).toEqual(['named', 'ok']);
  });

  it('knows when a chosen photo is a face photo', () => {
    const { sp } = fixtureCase('ortho');
    const photos = [meta('face', 'extraoral', 0), meta('mouth', 'intraoral', 1)];
    expect(hasFacePhoto(['face'], sp, photos)).toBe(true);
    expect(hasFacePhoto(['mouth'], sp, photos)).toBe(false);
    expect(hasFacePhoto([], sp, photos)).toBe(false);
  });

  it('counts a photo in the Cover / profile photo group as a face photo', () => {
    const { sp } = fixtureCase('ortho');
    expect(hasFacePhoto(['p'], sp, [meta('p', 'profile', 0, true)])).toBe(true);
  });
});
