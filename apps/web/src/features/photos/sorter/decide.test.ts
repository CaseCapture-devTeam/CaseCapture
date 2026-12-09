// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES, photoCategoriesFor } from '@/features/specialties/catalog';
import { analyzePixels, type FaceEvidence, type ImageStats } from '../classifier';
import { compact, toB64 } from './embed';
import { decide, personalExamples, type CorrectionRow, type DecideInput, type SharedModelView } from './decide';

const ortho = photoCategoriesFor(BUILT_IN_SPECIALTIES.ortho!);
const endo = photoCategoriesFor(BUILT_IN_SPECIALTIES.endo!);
const cosmetic = photoCategoriesFor(BUILT_IN_SPECIALTIES.cosmetic!);

const KIND_DIR: Record<string, number> = { face: 1, intra: 4, opg: 9, ceph: 13, rad: 17 };
function pic(kind: string, seed: number, noise = 0.3): Int8Array {
  let s = seed * 7919 + 13;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  return compact(Array.from({ length: 1024 }, (_, i) => Math.sin((i + 1) * KIND_DIR[kind]! * 0.37 + 0) + noise * rnd()))!;
}

/** Stats that mean "nothing the colour rules can place": a plain colour photo. */
const blank: ImageStats = { gr: 1, redness: 0, oralFrac: 0, skinFrac: 0, whiteFrac: 0, colorFrac: 0.5, edgeFrac: 0.1, w: 600, h: 800, teethFrac: 0, gumTeethFrac: 0, chroma: 40, skinCenterFrac: 0, grayChroma: 30, grayColorFrac: 0.5, darkFrac: 0 };
/** Stats of a clear mouth view. */
const mouth: ImageStats = { ...blank, oralFrac: 0.4, teethFrac: 0.3, gumTeethFrac: 0.25, w: 800, h: 600 };
const gray = (w: number, h: number): ImageStats => ({ ...blank, colorFrac: 0, chroma: 2, grayChroma: 2, grayColorFrac: 0, darkFrac: 0.4, w, h });
const face: FaceEvidence = { found: true, score: 0.9, areaFrac: 0.2, sideways: false };

const row = (kind: string, seed: number, to: string, specialty = 'ortho', over: Partial<CorrectionRow> = {}): CorrectionRow => ({ specialty, features: [], nameHint: '', from: 'x', to, at: seed, kind, embed: toB64(pic(kind, seed)), ...over });
const input = (over: Partial<DecideInput> = {}): DecideInput => ({ name: 'IMG-20260804-WA0001.jpg', stats: blank, face: null, embed: null, features: null, corrections: [], shared: null, specialty: 'ortho', cats: ortho, ...over });

describe('the decision, in order', () => {
  it('a descriptive file name decides first; a camera name decides nothing', () => {
    expect(decide(input({ name: 'lateral ceph.png', stats: blank }))).toMatchObject({ category: 'ceph', sure: true, source: 'name' });
    expect(decide(input({ name: 'tracing 2.png', stats: blank }))).toMatchObject({ category: 'tracing', sure: true, source: 'name' });
    expect(decide(input({ name: 'IMG-20260804-WA0001.jpg' }))).toMatchObject({ sure: false, source: 'none' });
  });

  it('a face the check found is a face, even when the dentist once moved a look-alike to another category', () => {
    const learned = [1, 2, 3, 4, 5].map((i) => row('intra', i, 'intraoral'));
    const d = decide(input({ face, embed: pic('intra', 50), corrections: learned }));
    expect(d).toMatchObject({ category: 'extraoral', kind: 'face', sure: true, source: 'face' });
  });

  it('a correction learned in ANOTHER specialty never beats a face either', () => {
    const learned = [1, 2, 3, 4, 5].map((i) => row('intra', i, 'intraoral', 'endo'));
    expect(decide(input({ face, embed: pic('intra', 50), corrections: learned })).source).toBe('face');
  });

  it('a wide gray picture is a panoramic X-ray', () => {
    expect(decide(input({ stats: gray(1600, 800) }))).toMatchObject({ category: 'opg', kind: 'opg', sure: true, source: 'xray' });
  });

  it('a gray picture of an ordinary shape is not sure by the rules; the dentist\'s own sorting then settles it', () => {
    const learned = [1, 2, 3, 4, 5].map((i) => row('ceph', i, 'ceph'));
    // a small film filled by the teeth (little black around them): a periapical or a skull film, the rules cannot tell
    const small = { ...gray(1200, 1000), darkFrac: 0.13 };
    expect(decide(input({ stats: small })).sure).toBe(false);
    expect(decide(input({ stats: small, embed: pic('ceph', 50), corrections: learned }))).toMatchObject({ category: 'ceph', kind: 'ceph', sure: true, source: 'personal' });
    // a landscape skull film on a big black background is a ceph by the rules
    expect(decide(input({ stats: gray(1200, 1000) }))).toMatchObject({ kind: 'ceph', sure: true, source: 'xray' });
  });

  it('the dentist\'s own sorting beats the shared sorter, and the shared sorter beats the colour rules', () => {
    const personal = [1, 2, 3, 4, 5].map((i) => row('rad', i, 'tracing'));
    const shared: SharedModelView = { version: 3, protos: { face: [pic('face', 90, 0.05)], intra: [pic('intra', 91, 0.05)], opg: [pic('opg', 92, 0.05)], ceph: [pic('ceph', 93, 0.05)], rad: [pic('rad', 94, 0.05)] } };
    const e = pic('rad', 60);
    expect(decide(input({ embed: e, corrections: personal, shared }))).toMatchObject({ category: 'tracing', source: 'personal' });
    expect(decide(input({ embed: e, shared }))).toMatchObject({ kind: 'rad', sure: true, source: 'shared' });
    // the colour rules (a clear mouth view) are only used when neither knows
    expect(decide(input({ stats: mouth, embed: pic('face', 70, 4) }))).toMatchObject({ kind: 'intra', sure: true, source: 'colour' });
  });

  it('what was learned by KIND in another specialty helps: the photo goes to this specialty\'s category of that kind', () => {
    const learned = [1, 2, 3, 4, 5].map((i) => row('rad', i, 'radiograph', 'prostho'));
    const d = decide(input({ specialty: 'endo', cats: endo, embed: pic('rad', 50), corrections: learned }));
    expect(d.kind).toBe('rad');
    expect(endo.map((c) => c.id)).toContain(d.category);
    expect(endo.find((c) => c.id === d.category)!.kind).toBe('rad');
  });

  it('old corrections (colour features only, no fingerprint) still teach when there is no fingerprint on this device', () => {
    const f = [1, 0.1, 0.2, 0.3, 0.1, 0.5, 0.1, 0];
    const old: CorrectionRow = { specialty: 'ortho', features: f, nameHint: '', from: 'extraoral', to: 'tracing', at: 1 };
    expect(decide(input({ features: f, corrections: [old] }))).toMatchObject({ category: 'tracing', source: 'personal', sure: true });
    expect(decide(input({ features: [9, 9, 9, 9, 9, 9, 9, 9], corrections: [old] })).sure).toBe(false);
  });

  it('a descriptive file name the dentist once corrected is honoured (their own words)', () => {
    const named: CorrectionRow = { specialty: 'ortho', features: [], nameHint: 'front smile', from: 'extraoral', to: 'intraoral', at: 1 };
    expect(decide(input({ name: 'front smile 3.jpg', corrections: [named] }))).toMatchObject({ category: 'intraoral', source: 'personal' });
  });

  it('always files the photo under a category the specialty has, also when it is not sure', () => {
    const ids = new Set(ortho.map((c) => c.id));
    for (const stats of [blank, mouth, gray(900, 1000), null]) expect(ids.has(decide(input({ stats })).category)).toBe(true);
  });

  it('turns pixels into a decision end to end', () => {
    const d = new Uint8ClampedArray(60 * 60 * 4);
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 90;
      d[i + 1] = 90;
      d[i + 2] = 92;
      d[i + 3] = 255;
    }
    expect(decide(input({ stats: analyzePixels(d, 60, 1800, 900) })).kind).toBe('opg');
  });

  it('an x-ray kind the specialty has no category for waits unsorted instead of landing in a wrong group', () => {
    const d = decide(input({ specialty: 'cosmetic', cats: cosmetic, name: 'opg.jpg', stats: blank }));
    expect(d.kind).toBe('opg');
    expect(d.sure).toBe(false);
    expect(cosmetic.map((c) => c.id)).toContain(d.category);
  });
});

describe('what the sorter learns from', () => {
  it('only corrections that carry a fingerprint and a learnable kind (never the cover, steps, diagnosis or "Don\'t use")', () => {
    const rows = [row('face', 1, 'extraoral'), { ...row('face', 2, 'unused'), kind: 'unused' }, { ...row('face', 3, 'steps'), kind: 'steps' }, { ...row('face', 4, 'x'), embed: undefined }, { ...row('face', 5, 'x'), embed: 'garbage' }];
    expect(personalExamples(rows, ortho, 'ortho')).toHaveLength(1);
  });

  it('a row from an older version gets its kind from the category when this specialty has it', () => {
    const r = row('intra', 1, 'intraoral');
    delete r.kind;
    expect(personalExamples([r], ortho, 'ortho')[0]!.kind).toBe('intra');
    expect(personalExamples([r], endo, 'endo')).toHaveLength(0);
  });
});
