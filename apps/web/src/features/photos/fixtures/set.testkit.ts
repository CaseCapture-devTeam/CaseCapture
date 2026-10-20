/**
 * Test-only: the fixture set of the photo-sorting tests and of the accuracy report (docs/photo-sorting-fix-2026-10-20.md).
 * Every picture is DRAWN (see draw.ts and the sample-case drawing kit); none is a real photo.
 */
import { analyzePixels, type FaceEvidence, type ImageStats } from '../classifier';
import { drawing } from '@/features/sample/art';
import { artInputOfRecipe } from '@/features/sample/artInput';
import { SAMPLE_SPECIALTY_IDS, loadRecipe } from '@/features/sample/recipes';
import type { DrawingKind } from '@/features/sample/art/types';
import { CAST, SKIN, faceSvg, filmSvg, mirrorSvg, objectSvg, rasterise, retractorSvg, type RGB, type Raster } from './draw.testkit';
import { oldAnalyzePixels, oldClassify, type OldStats } from './oldSorter.testkit';

export type Truth = 'face' | 'intra' | 'opg' | 'ceph' | 'rad' | 'other';

export interface Fixture {
  id: string;
  group: string;
  truth: Truth;
  /** A name the camera or WhatsApp would give: it says nothing. */
  name: string;
  raster: Raster;
  stats: ImageStats;
  old: OldStats;
  /** What a working face detector would say about this picture (a detector is not available in Node: this is the assumption the "with face check" column uses). */
  faceSim: FaceEvidence | null;
}

const dark: Record<string, RGB> = { green: [28, 58, 44], black: [22, 22, 24], white: [240, 240, 236] };
const walls: RGB[] = [[226, 222, 214], [190, 196, 200], [236, 230, 218], [214, 200, 184], [245, 245, 242]];

async function make(id: string, group: string, truth: Truth, drawn: { svg: string; w: number; h: number }, faceSim: FaceEvidence | null, o: { cast?: RGB; noise?: number; seed?: number } = {}): Promise<Fixture> {
  const raster = await rasterise(drawn.svg, drawn.w, drawn.h, { noise: 4, ...o });
  return {
    id,
    group,
    truth,
    name: `IMG-20260804-WA${String(id.length * 7 + (o.seed ?? 0)).padStart(4, '0')}.jpg`,
    raster,
    stats: analyzePixels(raster.grid, 60, drawn.w, drawn.h),
    old: oldAnalyzePixels(raster.grid, 60, drawn.w, drawn.h),
    faceSim: faceSim ?? { found: false, score: 0, areaFrac: 0, sideways: false },
  };
}

const found = (areaFrac: number, sideways: boolean): FaceEvidence => ({ found: true, score: 0.9, areaFrac, sideways });

/** Faces: 4 skin tones × 3 lights × 6 looks (head scarf, hair, smile, side view, landscape). */
async function faces(): Promise<Fixture[]> {
  const out: Fixture[] = [];
  let n = 0;
  const looks: Array<{ tag: string; cover: RGB | 'hair'; view?: 'front' | 'profile'; smile?: boolean; landscape?: boolean }> = [
    { tag: 'green scarf, smile', cover: dark.green, smile: true },
    { tag: 'black scarf', cover: dark.black },
    { tag: 'hair, smile', cover: 'hair', smile: true },
    { tag: 'white scarf, side view', cover: dark.white, view: 'profile' },
    { tag: 'hair, side view', cover: 'hair', view: 'profile' },
    { tag: 'green scarf, landscape', cover: dark.green, smile: true, landscape: true },
  ];
  for (const [skinName, skin] of Object.entries(SKIN))
    for (const [castName, cast] of Object.entries(CAST).filter(([k]) => !k.startsWith('harsh')))
      for (const look of looks) {
        n++;
        const f = faceSvg({ skin, cover: look.cover, view: look.view, smile: look.smile, landscape: look.landscape, wall: walls[n % walls.length], top: [[52, 74, 104], [120, 40, 60], [230, 230, 226], [30, 30, 34]][n % 4] as RGB });
        out.push(await make(`face ${skinName} ${castName} ${look.tag}`, 'face', 'face', f, found(f.faceArea, look.view === 'profile'), { cast, seed: n }));
      }
  // A very strong coloured light (a tungsten bulb, a cold neon tube): colour alone cannot be trusted here, so "not sure" is as good as a right answer.
  for (const [skinName, skin] of Object.entries(SKIN))
    for (const [castName, cast] of [['harshWarm', CAST.harshWarm], ['harshCool', CAST.harshCool]] as const) {
      n++;
      const f = faceSvg({ skin, cover: dark.green, smile: true, wall: walls[n % walls.length] });
      out.push(await make(`face ${skinName} ${castName} green scarf, smile`, 'face (very strong light)', 'face', f, found(f.faceArea, false), { cast, seed: n }));
    }
  return out;
}

/** Mouth views: retractor photos (teeth and gum tones, a little lip or skin at the edge), a mirror view, the drawn mouth views. */
async function mouths(): Promise<Fixture[]> {
  const out: Fixture[] = [];
  let n = 0;
  for (const edge of [SKIN.light, SKIN.olive, SKIN.brown, SKIN.dark])
    for (const shape of [{ w: 800, h: 600 }, { w: 900, h: 600 }, { w: 600, h: 800 }]) {
      n++;
      const r = retractorSvg({ skinEdge: edge, skinShare: 0.04 + (n % 3) * 0.03, teeth: n % 2 ? [238, 228, 205] : [226, 214, 186], gum: n % 3 ? [214, 108, 118] : [190, 90, 100], ...shape });
      out.push(await make(`retractor ${n}`, 'intra', 'intra', r, null, { cast: n % 4 === 0 ? CAST.warm : n % 4 === 1 ? CAST.cool : CAST.none, seed: 100 + n }));
    }
  out.push(await make('mirror occlusal', 'intra', 'intra', mirrorSvg(), null, { seed: 150 }));
  return out;
}

const TRUTH_OF_KIND: Record<DrawingKind, Truth> = {
  smile: 'face',
  profile: 'face',
  retracted: 'intra',
  lateralRight: 'intra',
  lateralLeft: 'intra',
  occlusalUpper: 'intra',
  occlusalLower: 'intra',
  lesion: 'intra',
  pano: 'opg',
  ceph: 'ceph',
  periapical: 'rad',
  bitewing: 'rad',
};

/** The sample-case drawings of every specialty (the drawing kit that makes the "sample case"), one per photo the recipes list. */
async function sampleDrawings(): Promise<Fixture[]> {
  const out: Fixture[] = [];
  const seen = new Set<string>();
  for (const sp of SAMPLE_SPECIALTY_IDS) {
    const recipe = await loadRecipe(sp);
    if (!recipe) continue;
    for (const spec of recipe.photos) {
      const key = `${spec.kind}:${spec.phase}:${spec.tooth ?? ''}`;
      if (sp !== 'ortho' && seen.has(key)) continue; // one of each look per other specialty is enough; ortho gets them all
      seen.add(key);
      const d = drawing(spec.kind, spec.phase, artInputOfRecipe(recipe, spec), 'en');
      const truth = TRUTH_OF_KIND[spec.kind];
      // The drawn profile is a side face: a working face check finds it. The close-up smile has no eyes: it is not found.
      const sim = spec.kind === 'profile' ? found(0.3, true) : null;
      out.push(await make(`sample ${sp} ${spec.kind} ${spec.phase}`, 'sample drawing', truth, d, sim, { noise: 0, seed: out.length }));
    }
  }
  return out;
}

/** Gray films photographed from a screen (a colour cast, any shape) and colour photos of things that are NOT mouths or faces. */
async function others(): Promise<Fixture[]> {
  const out: Fixture[] = [];
  const tints: RGB[] = [[1, 1, 1], [0.8, 0.95, 1.15], [1.1, 1, 0.85]];
  let n = 0;
  for (const tint of tints) {
    n++;
    out.push(await make(`film wide ${n}`, 'x-ray', 'opg', filmSvg({ w: 1200, h: 600, tint }), null, { seed: 200 + n }));
    out.push(await make(`film landscape ${n}`, 'x-ray', 'ceph', filmSvg({ w: 1000, h: 800, tint }), null, { seed: 210 + n }));
    out.push(await make(`film tall ${n}`, 'x-ray', 'rad', filmSvg({ w: 600, h: 800, tint }), null, { seed: 220 + n }));
  }
  const things: Array<[string, { w: number; h: number; paper: RGB; ink: RGB }]> = [
    ['printed form, tall', { w: 600, h: 840, paper: [244, 240, 228], ink: [40, 40, 60] }],
    ['printed form, wide', { w: 900, h: 600, paper: [250, 250, 246], ink: [30, 60, 90] }],
    ['plaster model on a desk, tall', { w: 600, h: 800, paper: [226, 214, 190], ink: [96, 92, 90] }],
    ['poster, very tall', { w: 480, h: 900, paper: [210, 230, 215], ink: [30, 90, 70] }],
  ];
  for (const [name, o] of things) {
    n++;
    out.push(await make(name, 'other', 'other', objectSvg(o), null, { seed: 230 + n }));
  }
  return out;
}

let cached: Promise<Fixture[]> | null = null;
export function fixtures(): Promise<Fixture[]> {
  cached ??= Promise.all([faces(), mouths(), sampleDrawings(), others()]).then((a) => a.flat());
  return cached;
}

export interface Tally {
  total: number;
  right: number;
  /** Not sure (waits in "Not sorted yet") and the best guess was right / wrong. */
  unsureGuessRight: number;
  unsureGuessWrong: number;
  /** Sure and wrong: the photo landed in a wrong category without a warning. */
  wrong: number;
}

type Decide = (f: Fixture) => { kind: string; sure: boolean };

/** Counts outcomes per group. A photo that is none of the known kinds ('other') is right only when the sorter says "not sure". */
export function tally(fx: Fixture[], decide: Decide): Record<string, Tally> {
  const out: Record<string, Tally> = {};
  for (const f of fx) {
    const t = (out[f.group] ??= { total: 0, right: 0, unsureGuessRight: 0, unsureGuessWrong: 0, wrong: 0 });
    const v = decide(f);
    t.total++;
    if (f.truth === 'other') {
      if (v.sure) t.wrong++;
      else t.right++;
    } else if (v.sure) {
      if (v.kind === f.truth) t.right++;
      else t.wrong++;
    } else if (v.kind === f.truth) t.unsureGuessRight++;
    else t.unsureGuessWrong++;
  }
  return out;
}

export const decideOld: Decide = (f) => ({ kind: oldClassify(f.name, f.old), sure: true });
