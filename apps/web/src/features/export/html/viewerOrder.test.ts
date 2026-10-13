import { describe, expect, it, vi } from 'vitest';
import { deckFixture } from '../verify/fixtures';
import { caseHtmlData } from './index';
import { viewerOrder } from './viewerOrder';

vi.setConfig({ testTimeout: 60000 });

const cat = (id: string, label: string) => ({ id, label, kind: id }) as never;
const photo = (id: string, category: string) => ({ id, category, dataUrl: `data:${id}` }) as never;

describe('the order of the photo viewer (viewerOrder)', () => {
  const ctx = {
    cats: [cat('profile', 'Profile'), cat('face', 'Face'), cat('intra', 'Intraoral'), cat('steps', 'Steps'), cat('final', 'After')],
    photos: [photo('a', 'intra'), photo('b', 'face'), photo('c', 'intra'), photo('d', 'steps'), photo('e', 'final'), photo('f', 'profile'), photo('g', 'old-category')],
  };
  const run = (...lists: string[][]) => [...viewerOrder(ctx, lists).entries()].map(([src, p]) => [src.slice(5), p.n, p.label]);

  it('walks category by category in the order of the specialty, each category together', () => {
    // the page prints a, b, c, d, e (as the gallery runs); the viewer groups them by category
    expect(run(['data:a', 'data:b', 'data:c', 'data:d', 'data:e'])).toEqual([
      ['b', 0, 'Face'],
      ['a', 1, 'Intraoral'],
      ['c', 2, 'Intraoral'],
      ['d', 3, 'Steps'],
      ['e', 4, 'After'],
    ]);
  });

  it('puts the hero and the cover strip INSIDE their category (after the pictures printed first), not at the front', () => {
    // 'c' is the hero, 'e' a cover picture: both are also printed later in their own category
    const out = run(['data:a', 'data:d'], ['data:c', 'data:e']);
    expect(out.map((x) => x[0])).toEqual(['a', 'c', 'd', 'e']);
    expect(out.find((x) => x[0] === 'c')![2]).toBe('Intraoral');
    // a hero in the profile category sits in that (first) category's place, still before the face photos
    expect(run(['data:b'], ['data:f']).map((x) => x[0])).toEqual(['f', 'b']);
  });

  it('places a picture once, where it first appears, and ignores empty entries', () => {
    expect(run(['data:a', '', 'data:a'], ['data:a']).map((x) => x[0])).toEqual(['a']);
  });

  it('puts a picture of an unknown category (or one the case does not hold) last, with no category name', () => {
    expect(run(['data:g', 'data:a'], ['data:nobody'])).toEqual([
      ['a', 0, 'Intraoral'],
      ['g', 1, ''],
      ['nobody', 2, ''],
    ]);
  });

  it('is empty for a page with no pictures', () => {
    expect(viewerOrder({ cats: [], photos: [] }, [[], []]).size).toBe(0);
  });
});

describe('the page data hands every picture its place in the viewer', () => {
  it('numbers the hero, the cover strip, the gallery, the findings and the step photos category by category, and names the category', async () => {
    const f = deckFixture({
      lang: 'en',
      stepPhotos: { plan: ['ba', 'd'], stages: 3, steps: 3, loose: 2 },
      findingPhotos: { plan: [1, 1] },
      mutate: (x) => {
        x.c.heroId = 'ph3'; // the hero is a Cephalometric picture: it must sit among the cephalometric ones, not first
      },
    });
    const data = await caseHtmlData(f.ctx);
    // categories: face, intra, opg, ceph, tracing, ..., diagnosis, steps (this order is the specialty's)
    const g = data.gallery as { src: string; label: string; lb: number; lbc: string }[];
    expect(g.map((x) => x.lb)).toEqual([0, 1, 2, 3, 4]);
    expect(g.map((x) => x.lbc)).toEqual(g.map((x) => x.label));
    // the hero is the same picture as the gallery's 4th card, with the same number
    expect(data.hero.imgLb).toEqual({ lb: 3, lbc: 'Cephalometric (lateral)' });
    expect(data.hero.strip).toEqual([{ src: g[1]!.src, lb: 1, lbc: 'Intraoral' }]);
    // the findings' pictures follow the gallery (diagnosis), then the step photos by stage and step (a before/after pair side by side, then the rest), then the loose ones
    const fp = (data.findingPhotos as { photos: { lb: number; lbc: string }[] }[]).flatMap((x) => x.photos);
    expect(fp.map((p) => p.lb)).toEqual([5, 6]);
    expect(new Set(fp.map((p) => p.lbc))).toEqual(new Set(['Diagnosis photos']));
    const sp = (data.journey as { photos: { pairs: { before: { lb: number; lbc: string }; after: { lb: number } }[]; rest: { lb: number }[] }[] }[]).flatMap((r) => r.photos);
    expect(sp.flatMap((s) => s.pairs.map((p) => [p.before.lb, p.after.lb]))).toEqual([[7, 8]]);
    expect(sp.flatMap((s) => s.rest.map((r) => r.lb))).toEqual([9]);
    expect((data.stepGallery as { lb: number; lbc: string }[]).map((x) => [x.lb, x.lbc])).toEqual([
      [10, 'Treatment-step photos'],
      [11, 'Treatment-step photos'],
    ]);
  });
});
