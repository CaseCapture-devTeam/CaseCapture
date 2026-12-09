// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { analyzePixels, isGrayscale, pixelClass, sortPhoto, type FaceEvidence } from './classifier';
import { fixtures, tally, decideOld, type Fixture } from './fixtures/set.testkit';
import { CAST, SKIN, faceSvg, filmSvg, objectSvg, rasterise } from './fixtures/draw.testkit';

/**
 * The automatic sorter on DRAWN pictures (see fixtures/draw.ts and the sample-case drawing kit): faces in four skin tones under three lights, head scarves, smiles, a side view, mouth
 * views, X-rays and things that are none of those. No real photo is used. The "face check" is simulated by what a working detector says about each drawing (a detector cannot run in
 * Node): the real one is tested apart (sorter/faceDetect.test.ts) and by hand (docs/photo-sorting-fix-2026-10-20.md).
 */
const XRAY = new Set(['opg', 'ceph', 'rad']);
const NO_FACE: FaceEvidence = { found: false, score: 0, areaFrac: 0, sideways: false };
const withFace = (f: Fixture) => sortPhoto(f.name, f.stats, f.faceSim ?? NO_FACE);
const rulesOnly = (f: Fixture) => sortPhoto(f.name, f.stats, null);

describe('the old sorter, on the same pictures (why it went wrong)', () => {
  it('put many faces in the wrong category without any doubt, and sent colour photos to the X-ray kinds', async () => {
    const fx = await fixtures();
    const t = tally(fx, decideOld);
    expect(t['face']!.wrong).toBeGreaterThan(40);
    expect(t['other']!.wrong).toBe(4);
    const colourToXray = fx.filter((f) => !XRAY.has(f.truth) && XRAY.has(decideOld(f).kind));
    expect(colourToXray.length).toBeGreaterThan(5);
  });
});

describe('the new sorter: never a confident wrong answer', () => {
  it('rules only (no face check available): no photo is filed wrongly with confidence', async () => {
    const fx = await fixtures();
    const bad = fx.filter((f) => (f.truth === 'other' ? rulesOnly(f).sure : rulesOnly(f).sure && rulesOnly(f).kind !== f.truth));
    expect(bad.map((f) => `${f.id} -> ${rulesOnly(f).kind}`)).toEqual([]);
  });

  it('with the face check: no photo is filed wrongly with confidence either', async () => {
    const fx = await fixtures();
    const bad = fx.filter((f) => (f.truth === 'other' ? withFace(f).sure : withFace(f).sure && withFace(f).kind !== f.truth));
    expect(bad.map((f) => `${f.id} -> ${withFace(f).kind}`)).toEqual([]);
  });

  it('a photo with real colour is NEVER filed as an X-ray kind (opg / ceph / rad), whatever its shape', async () => {
    const fx = await fixtures();
    for (const f of fx.filter((x) => !XRAY.has(x.truth))) {
      expect(XRAY.has(rulesOnly(f).kind), `${f.id} rules only`).toBe(false);
      expect(XRAY.has(withFace(f).kind), `${f.id} with face check`).toBe(false);
    }
  });

  it('a tall colour photo is not a lateral X-ray, a wide one is not a panoramic one', async () => {
    const tall = await rasterise(objectSvg({ w: 600, h: 900, paper: [236, 232, 220], ink: [40, 60, 90] }).svg, 600, 900);
    expect(sortPhoto('IMG-20260804-WA0001.jpg', analyzePixels(tall.grid, 60, 600, 900), null).kind).not.toBe('ceph');
    const wide = await rasterise(objectSvg({ w: 1600, h: 700, paper: [236, 232, 220], ink: [40, 60, 90] }).svg, 1600, 700);
    expect(sortPhoto('IMG-20260804-WA0002.jpg', analyzePixels(wide.grid, 60, 1600, 700), null).kind).not.toBe('opg');
  });
});

describe('the new sorter: faces', () => {
  it('every face (4 skin tones, 3 lights, scarf / hair, smile, side view) is a face with the face check', async () => {
    const faces = (await fixtures()).filter((f) => f.group === 'face' || f.group === 'face (very strong light)');
    expect(faces.length).toBeGreaterThanOrEqual(80);
    // (a face in a red top under a coloured light has so much gum-coloured area and so little skin that it is rather left for the dentist than guessed)
    expect(faces.filter((f) => withFace(f).kind === 'face' && withFace(f).sure).length).toBeGreaterThanOrEqual(faces.length * 0.9);
    expect(faces.filter((f) => withFace(f).sure && withFace(f).kind !== 'face')).toEqual([]);
  });

  it('without the face check most faces are still faces or "not sure", and a dark scarf never makes a mouth view', async () => {
    const faces = (await fixtures()).filter((f) => f.group === 'face');
    const sureFace = faces.filter((f) => rulesOnly(f).sure && rulesOnly(f).kind === 'face').length;
    expect(sureFace).toBeGreaterThanOrEqual(faces.length * 0.45);
    expect(faces.filter((f) => rulesOnly(f).sure && rulesOnly(f).kind === 'intra')).toEqual([]);
  });

  it('a face the check finds beats everything the colours say, but a tiny "face" inside a mouth view does not', async () => {
    // a mouth view with some skin around it (lips, cheeks): a big face the check finds there is believed
    const f = (await fixtures()).find((x) => x.group === 'intra' && rulesOnly(x).sure && rulesOnly(x).kind === 'intra' && x.stats.skinFrac >= 0.05)!;
    const tiny: FaceEvidence = { found: true, score: 0.9, areaFrac: 0.03, sideways: false };
    expect(sortPhoto(f.name, f.stats, tiny).kind).toBe('intra');
    const big: FaceEvidence = { found: true, score: 0.9, areaFrac: 0.3, sideways: false };
    expect(sortPhoto(f.name, f.stats, big).kind).toBe('face');
  });

  it('a face finder that sees a "face" in a picture made only of mouth tissue (a mirror view of the palate and teeth) is not believed, and a weak face with no skin to confirm it is not either', async () => {
    const occlusal = (await fixtures()).find((f) => f.id === 'sample tmd occlusalUpper during')!;
    const fooled: FaceEvidence = { found: true, score: 0.9, areaFrac: 0.5, sideways: false };
    expect(sortPhoto(occlusal.name, occlusal.stats, fooled).kind).not.toBe('face');
    const face = (await fixtures()).find((f) => f.group === 'face' && f.stats.oralFrac < 0.1)!;
    const noSkin = { ...face.stats, skinFrac: 0 };
    expect(sortPhoto(face.name, noSkin, { found: true, score: 0.6, areaFrac: 0.2, sideways: false }).sure).toBe(false);
    expect(sortPhoto(face.name, noSkin, { found: true, score: 0.9, areaFrac: 0.2, sideways: false })).toMatchObject({ kind: 'face', sure: true });
  });

  it('skin of every tone is skin, and gum, lips and teeth are not', () => {
    const SKIN_CLASS = 1;
    const MUCOSA_CLASS = 2;
    for (const c of Object.values(SKIN)) {
      expect(pixelClass(c[0], c[1], c[2])).toBe(SKIN_CLASS);
      // under a moderate warm or cool light a skin tone is never taken for gum (the white-balance step of analyzePixels does the rest)
      for (const cast of [CAST.warm, CAST.cool]) expect(pixelClass(c[0] * cast[0], c[1] * cast[1], c[2] * cast[2])).not.toBe(MUCOSA_CLASS);
    }
    expect(pixelClass(214, 108, 118)).toBe(MUCOSA_CLASS); // gum
    expect(pixelClass(190, 90, 100)).toBe(MUCOSA_CLASS); // lip
    expect(pixelClass(238, 228, 205)).toBe(3); // tooth
    expect(pixelClass(28, 58, 44)).toBe(0); // a dark green scarf
  });
});

describe('the new sorter: X-rays and the rest', () => {
  it('a wide gray picture is a panoramic X-ray and a landscape skull film a ceph, with confidence; other gray pictures are only a best guess', async () => {
    const fx = (await fixtures()).filter((f) => f.truth === 'opg');
    expect(fx.length).toBeGreaterThan(2);
    for (const f of fx) expect(rulesOnly(f), f.id).toMatchObject({ kind: 'opg', sure: true });
    for (const f of (await fixtures()).filter((x) => x.truth === 'ceph')) expect(rulesOnly(f).kind, f.id).toBe('ceph');
    for (const f of (await fixtures()).filter((x) => x.truth === 'rad')) expect(rulesOnly(f).sure, f.id).toBe(false);
  });

  it('an X-ray photographed from a tinted screen is still a gray picture', async () => {
    for (const tint of [[0.8, 0.95, 1.15], [1.1, 1, 0.85]] as const) {
      const r = await rasterise(filmSvg({ w: 1200, h: 600, tint: [...tint] }).svg, 1200, 600);
      expect(isGrayscale(analyzePixels(r.grid, 60, 1200, 600))).toBe(true);
    }
  });

  it('a photo the sorter cannot place (a form, a model on a desk) is not sorted, never guessed', async () => {
    for (const f of (await fixtures()).filter((x) => x.truth === 'other')) expect(withFace(f).sure, f.id).toBe(false);
  });

  it('a close-up smile (lips and teeth with skin around) is not sure, it waits for the dentist', async () => {
    const smile = (await fixtures()).find((f) => f.id === 'sample ortho smile before')!;
    expect(withFace(smile).sure).toBe(false);
  });

  it('a descriptive file name still decides, and a camera name decides nothing', async () => {
    const f = (await fixtures()).find((x) => x.group === 'face')!;
    expect(sortPhoto('final result.jpg', f.stats, null)).toMatchObject({ kind: 'final', sure: true, source: 'name' });
    expect(sortPhoto('IMG-20260804-WA0003.jpg', null, null).sure).toBe(false);
  });
});

describe('the pictures themselves (faces drawn here are readable by the colour rules too)', () => {
  it('a light-skin portrait with a green scarf shows skin in the middle of the frame', async () => {
    const f = faceSvg({ skin: SKIN.light, cover: [28, 58, 44], smile: true });
    const r = await rasterise(f.svg, f.w, f.h);
    const s = analyzePixels(r.grid, 60, f.w, f.h);
    expect(s.skinFrac).toBeGreaterThan(0.08);
    expect(s.skinCenterFrac).toBeGreaterThan(0.2);
    expect(s.oralFrac).toBeLessThan(0.06);
  });
});

/** `REPORT=1 npx vitest run src/features/photos/classifier.sort.test.ts` prints the accuracy table of docs/photo-sorting-fix-2026-10-20.md. */
describe('accuracy table', () => {
  it('counts the outcomes before and after (printed with REPORT=1)', async () => {
    const fx = await fixtures();
    const cols = [
      ['before (old sorter)', tally(fx, decideOld)],
      ['after, colour rules only', tally(fx, (f) => rulesOnly(f))],
      ['after, with the face check', tally(fx, (f) => withFace(f))],
    ] as const;
    if (process.env.REPORT) {
      const groups = [...new Set(fx.map((f) => f.group))];
      const line = (t: ReturnType<typeof tally>[string] | undefined) => (t ? `${t.right} right, ${t.unsureGuessRight + t.unsureGuessWrong} not sure, ${t.wrong} wrong` : '-');
      const out = ['| Group (n) | ' + cols.map((c) => c[0]).join(' | ') + ' |', '|---|' + cols.map(() => '---|').join('')];
      for (const g of groups) out.push(`| ${g} (${fx.filter((f) => f.group === g).length}) | ` + cols.map((c) => line(c[1][g])).join(' | ') + ' |');
      const total = (t: ReturnType<typeof tally>) => Object.values(t).reduce((a, v) => ({ total: a.total + v.total, right: a.right + v.right, unsureGuessRight: a.unsureGuessRight + v.unsureGuessRight, unsureGuessWrong: a.unsureGuessWrong + v.unsureGuessWrong, wrong: a.wrong + v.wrong }), { total: 0, right: 0, unsureGuessRight: 0, unsureGuessWrong: 0, wrong: 0 });
      out.push(`| **All (${fx.length})** | ` + cols.map((c) => `**${line(total(c[1]))}**`).join(' | ') + ' |');
      console.log('\n' + out.join('\n') + '\n');
    }
    const after = cols[2][1];
    expect(Object.values(after).every((g) => g.wrong === 0)).toBe(true);
  });
});
