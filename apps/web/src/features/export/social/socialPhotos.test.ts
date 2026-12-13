import { describe, expect, it } from 'vitest';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { beforeAfterPhotos, buildPreviewContext } from '../context';
import { fixtureCase } from '../preview/fixtures';
import { casePair, chosenPair, pickablePhotos, showsFace, socialNeed } from './socialPhotos';

describe('which photos the picture shows', () => {
  it('the case pair is exactly the pair the deck, the page and the stories show', () => {
    const f = fixtureCase('cosmetic');
    for (const pick of [{ b: [], a: [] }, { b: ['ph2'], a: ['ph4'] }, { b: ['ph1'], a: [] }]) {
      const c = { ...f.c, beforeIds: pick.b, afterIds: pick.a };
      const ba = beforeAfterPhotos(buildPreviewContext(c, f.sp, f.photos));
      expect(casePair(c, f.sp, f.photos)).toEqual({ beforeId: ba.before[0]?.id ?? null, afterId: ba.after[0]?.id ?? null });
    }
  });
  it('photos the dentist picked on the photos step win', () => {
    const f = fixtureCase('cosmetic');
    const c = { ...f.c, beforeIds: ['ph2'], afterIds: ['ph4'] };
    expect(casePair(c, f.sp, f.photos)).toEqual({ beforeId: 'ph2', afterId: 'ph4' });
  });
  it('without a pick the first face or mouth photo is before and the first final photo is after', () => {
    const f = fixtureCase('cosmetic', { photoCount: 8 });
    const pair = casePair({ ...f.c, beforeIds: [], afterIds: [] }, f.sp, f.photos);
    const cats = photoCategoriesFor(f.sp);
    const cat = (id: string | null) => cats.find((c) => c.id === f.photos.find((p) => p.id === id)?.category)?.kind;
    expect(['face', 'intra', 'during']).toContain(cat(pair.beforeId));
    if (pair.afterId) expect(cat(pair.afterId)).toBe('final');
  });
  it('a case with no photos has no pair', () => {
    const f = fixtureCase('cosmetic');
    expect(casePair({ ...f.c, beforeIds: [], afterIds: [] }, f.sp, [])).toEqual({ beforeId: null, afterId: null });
  });
});

describe('the dentist picks', () => {
  const photos = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('a pick for a place beats the case pair; a pick of a photo that is gone does not count', () => {
    const pair = { beforeId: 'a', afterId: 'b' };
    expect(chosenPair(pair, {}, photos)).toEqual(pair);
    expect(chosenPair(pair, { after: 'c' }, photos)).toEqual({ beforeId: 'a', afterId: 'c' });
    expect(chosenPair(pair, { before: 'gone' }, photos)).toEqual(pair);
    expect(chosenPair({ beforeId: 'gone', afterId: null }, {}, photos)).toEqual({ beforeId: null, afterId: null });
  });
  it('photos in "Don\'t use" are not offered', () => {
    const f = fixtureCase('cosmetic');
    const cats = photoCategoriesFor(f.sp);
    const list = [...f.photos, { ...f.photos[0], id: 'unused1', category: 'unused' }];
    const pick = pickablePhotos(list, cats);
    expect(pick.map((p) => p.id)).not.toContain('unused1');
    expect(pick.length).toBe(f.photos.length);
  });
});

describe('what is needed', () => {
  it('fewer than two usable photos: the case needs photos', () => {
    expect(socialNeed({ beforeId: null, afterId: null }, 1)).toBe('photos');
    expect(socialNeed({ beforeId: 'a', afterId: 'b' }, 0)).toBe('photos');
  });
  it('a place without a photo: choose it; the same photo twice: choose two', () => {
    expect(socialNeed({ beforeId: 'a', afterId: null }, 3)).toBe('pick');
    expect(socialNeed({ beforeId: null, afterId: 'a' }, 3)).toBe('pick');
    expect(socialNeed({ beforeId: 'a', afterId: 'a' }, 3)).toBe('same');
    expect(socialNeed({ beforeId: 'a', afterId: 'b' }, 2)).toBe('none');
  });
});

describe('the consent check (faces)', () => {
  const f = fixtureCase('ortho', { photoCount: 8 });
  const cats = photoCategoriesFor(f.sp);
  const faceCat = cats.find((c) => c.kind === 'face')!;
  const intraCat = cats.find((c) => c.kind === 'intra')!;
  const photos = [
    { id: 'face1', category: faceCat.id },
    { id: 'mouth1', category: intraCat.id },
    { id: 'mouth2', category: intraCat.id },
    { id: 'profile1', category: 'profile' },
  ];
  it('either photo in a face category asks for consent', () => {
    expect(showsFace(['face1', 'mouth1'], photos, f.sp)).toBe(true);
    expect(showsFace(['mouth1', 'face1'], photos, f.sp)).toBe(true);
  });
  it('two mouth photos do not', () => {
    expect(showsFace(['mouth1', 'mouth2'], photos, f.sp)).toBe(false);
    expect(showsFace([null, null], photos, f.sp)).toBe(false);
  });
  it('the cover / profile portrait counts as a face too', () => {
    expect(showsFace(['mouth1', 'profile1'], photos, f.sp)).toBe(true);
  });
});
