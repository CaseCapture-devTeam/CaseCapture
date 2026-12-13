// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { drawing, type ArtInput, type DrawingKind, type Phase } from './index';
import { cephNumbers, cephPoints } from './skeletal';
import { resolve } from './state';
import { STORIES, EXTRA_LESIONS, buildSheet } from './sheet';
import { MARK_TEXT } from './common';

const KINDS: DrawingKind[] = ['smile', 'retracted', 'lateralRight', 'lateralLeft', 'occlusalUpper', 'occlusalLower', 'pano', 'periapical', 'bitewing', 'ceph', 'profile', 'lesion'];
const PHASES: Phase[] = ['before', 'during', 'after'];
const T = (status: string[]) => ({ status });
const empty = (look: ArtInput['look'] = {}): ArtInput => ({ look, chart: { teeth: {} }, plan: { teeth: {} } });

const parse = (svg: string): Document => new DOMParser().parseFromString(svg, 'image/svg+xml');
const fdis = (svg: string, layer?: string): string[] =>
  [...parse(svg).querySelectorAll('g[data-fdi]')].filter((g) => !layer || g.getAttribute('data-layer') === layer).map((g) => g.getAttribute('data-fdi')!);

describe('every kind, phase and language', () => {
  const input = STORIES[0].input;
  for (const kind of KINDS) {
    for (const phase of PHASES) {
      for (const lang of ['en', 'ar'] as const) {
        it(`${kind} / ${phase} / ${lang} is well formed, safe and marked`, () => {
          const d = drawing(kind, phase, { ...input, look: { ...input.look, lesion: { kind: 'ulcer', site: 'tongue', size: 8 } } }, lang);
          const doc = parse(d.svg);
          expect(doc.querySelector('parsererror')).toBeNull();
          expect(doc.documentElement.nodeName).toBe('svg');
          expect(d.svg).not.toMatch(/<image|<script|<foreignObject|href=|xlink:|javascript:|@import|url\(["']?https?:/i);
          const mark = doc.querySelector('g[data-role="mark"] text');
          expect(mark?.textContent).toBe(MARK_TEXT[lang]);
          expect(MARK_TEXT.en).toBe('Illustration');
          expect(MARK_TEXT.ar).toMatch(/[؀-ۿ]/);
          expect(d.svg.length).toBeLessThan(150 * 1024);
          expect(d.w).toBeGreaterThan(500);
          expect(d.alt.en.length).toBeGreaterThan(10);
          expect(d.alt.ar).toMatch(/[؀-ۿ]/);
          expect(d.svg).not.toMatch(/—|–/);
        });
      }
    }
  }
});

describe('the mark sits in the right bottom corner', () => {
  it('bottom-left in English, bottom-right in Arabic', () => {
    const en = parse(drawing('retracted', 'before', empty(), 'en').svg).querySelector('g[data-role="mark"] rect')!;
    const ar = parse(drawing('retracted', 'before', empty(), 'ar').svg).querySelector('g[data-role="mark"] rect')!;
    expect(Number(en.getAttribute('x'))).toBeLessThan(100);
    expect(Number(ar.getAttribute('x'))).toBeGreaterThan(1400);
  });
});

describe('speed and determinism', () => {
  it('the same input gives the identical string', () => {
    for (const kind of KINDS) {
      const a = drawing(kind, 'after', STORIES[1].input, 'en').svg;
      const b = drawing(kind, 'after', STORIES[1].input, 'en').svg;
      expect(a).toBe(b);
    }
  });
  it('a drawing builds fast', () => {
    drawing('retracted', 'before', STORIES[0].input, 'en');
    const t0 = performance.now();
    const n = 12;
    for (let i = 0; i < n; i++) drawing(KINDS[i % KINDS.length], 'before', STORIES[0].input, 'en');
    expect((performance.now() - t0) / n).toBeLessThan(120);
  });
  it('another seed changes the picture, the same seed does not', () => {
    const a = drawing('retracted', 'before', empty({ crowding: { before: 0.8 }, seed: 1 }), 'en').svg;
    const b = drawing('retracted', 'before', empty({ crowding: { before: 0.8 }, seed: 2 }), 'en').svg;
    expect(a).not.toBe(b);
  });
});

describe('tooth counts and gaps', () => {
  it('a full permanent mouth draws 28 teeth in the frontal, occlusal and X-ray views', () => {
    const input = empty();
    expect(fdis(drawing('retracted', 'before', input, 'en').svg)).toHaveLength(28);
    expect(fdis(drawing('occlusalUpper', 'before', input, 'en').svg)).toHaveLength(14);
    expect(fdis(drawing('occlusalLower', 'before', input, 'en').svg)).toHaveLength(14);
    expect(fdis(drawing('pano', 'before', input, 'en').svg)).toHaveLength(28);
  });
  it('wisdom teeth appear only when the chart has them', () => {
    const input: ArtInput = { ...empty(), chart: { teeth: { '18': T(['caries']), '48': T(['restoration']) } } };
    const ids = fdis(drawing('retracted', 'before', input, 'en').svg);
    expect(ids).toHaveLength(30);
    expect(ids).toContain('18');
    expect(ids).toContain('48');
    expect(fdis(drawing('retracted', 'before', { ...empty(), chart: { teeth: { '18': T(['missing']) } } }, 'en').svg)).toHaveLength(28);
  });
  it('a missing tooth leaves a gap and the planned implant fills it in the after phase', () => {
    const input: ArtInput = { look: {}, chart: { teeth: { '36': T(['missing']) } }, plan: { teeth: { '36': { plan: ['implant'] } } } };
    const full = { retracted: 28, occlusalLower: 14, pano: 28 } as const;
    for (const kind of ['retracted', 'occlusalLower', 'pano'] as const) {
      const before = fdis(drawing(kind, 'before', input, 'en').svg);
      const after = fdis(drawing(kind, 'after', input, 'en').svg);
      expect(before).not.toContain('36');
      expect(before).toHaveLength(full[kind] - 1);
      expect(after).toContain('36');
      expect(after).toHaveLength(full[kind]);
    }
    // the middle of treatment shows the healing cap in the photo (still a gap in the tooth list)
    expect(fdis(drawing('retracted', 'during', input, 'en').svg)).not.toContain('36');
  });
  it('a planned extraction becomes a gap, a planned bridge pontic fills one', () => {
    const input: ArtInput = { look: {}, chart: { teeth: { '14': T(['extraction']), '46': T(['missing']) } }, plan: { teeth: { '14': { plan: ['extraction'] }, '46': { plan: ['bridgePontic'] } } } };
    expect(fdis(drawing('retracted', 'before', input, 'en').svg)).toContain('14');
    expect(fdis(drawing('retracted', 'after', input, 'en').svg)).not.toContain('14');
    expect(fdis(drawing('retracted', 'after', input, 'en').svg)).toContain('46');
  });
  it('primary dentition has 20 teeth with primary numbers', () => {
    const ids = fdis(drawing('retracted', 'before', empty({ dentition: 'primary' }), 'en').svg);
    expect(ids).toHaveLength(20);
    expect(ids.every((i) => /^[5-8][1-5]$/.test(i))).toBe(true);
    expect(fdis(drawing('occlusalUpper', 'before', empty({ dentition: 'primary' }), 'en').svg)).toHaveLength(10);
  });
  it('mixed dentition draws permanent incisors and first molars with primary canines and molars', () => {
    const ids = fdis(drawing('retracted', 'before', empty({ dentition: 'mixed' }), 'en').svg);
    expect(ids).toHaveLength(24);
    for (const id of ['11', '12', '16', '53', '54', '55', '63', '84', '85', '41', '46']) expect(ids).toContain(id);
    expect(ids).not.toContain('13');
    expect(ids).not.toContain('14');
    // the unerupted permanent successors are drawn in the pano as buds only, not as erupted teeth
    const pano = drawing('pano', 'before', empty({ dentition: 'mixed' }), 'en').svg;
    expect(fdis(pano)).not.toContain('13');
  });
  it('unknown option ids are ignored', () => {
    const input: ArtInput = { look: {}, chart: { teeth: { '11': T(['zzz.unknown', 'caries.deep']), '99': T(['caries']) } }, plan: { teeth: { '11': { plan: ['nonsense'] }, '77': { plan: ['crown'] } } } };
    for (const kind of KINDS) expect(() => drawing(kind, 'after', input, 'en')).not.toThrow();
  });
});

describe('layers: upper teeth overlap the lower crowns', () => {
  for (const kind of ['retracted', 'smile', 'lateralRight', 'lateralLeft'] as const) {
    it(`${kind}: every lower tooth is drawn before every upper tooth`, () => {
      const doc = parse(drawing(kind, 'before', STORIES[0].input, 'en').svg);
      const layers = [...doc.querySelectorAll('g[data-fdi]')].map((g) => g.getAttribute('data-layer'));
      expect(layers.length).toBeGreaterThan(8);
      const lastLower = layers.lastIndexOf('lower');
      const firstUpper = layers.indexOf('upper');
      expect(lastLower).toBeGreaterThanOrEqual(0);
      expect(firstUpper).toBeGreaterThan(lastLower);
    });
  }
  it('the upper incisal edge is lower on the page than the lower incisal edge (overbite)', () => {
    const doc = parse(drawing('retracted', 'before', empty({ overbite: { before: 3 } }), 'en').svg);
    const tf = (fdi: string): string => doc.querySelector(`g[data-fdi="${fdi}"]`)!.getAttribute('transform')!;
    const y = (s: string): number => Number(/translate\(([-\d.]+) ([-\d.]+)\)/.exec(s)![2]);
    // upper neck is above the biting plane, lower neck is below it
    expect(y(tf('11'))).toBeLessThan(y(tf('41')));
  });
});

describe('state: findings and plan', () => {
  it('applies the plan only in the later phases', () => {
    const input: ArtInput = { look: {}, chart: { teeth: { '16': T(['caries.deep']) } }, plan: { teeth: { '16': { plan: ['rct', 'crown'] } } } };
    const b = resolve(input, 'before').teeth.get('16')!;
    const d = resolve(input, 'during').teeth.get('16')!;
    const a = resolve(input, 'after').teeth.get('16')!;
    expect(b.caries).toBe(3);
    expect(b.crown).toBe('natural');
    expect(d.file).toBe(true);
    expect(d.crown).toBe('natural');
    expect(a.crown).toBe('crown');
    expect(a.rct).toBe(true);
    expect(a.caries).toBe(0);
  });
  it('a phase that is not given repeats the nearest earlier one', () => {
    const input = empty({ whiteness: { before: 0.2 } });
    expect(resolve(input, 'after').look.whiteness).toBe(0.2);
    expect(resolve(empty({ whiteness: { before: 0.2, after: 0.9 } }), 'during').look.whiteness).toBe(0.2);
  });
});

describe('the ceph is built from its numbers', () => {
  const angle = (a: readonly [number, number], b: readonly [number, number]) => {
    const dot = a[0] * b[0] + a[1] * b[1];
    return (Math.acos(dot / (Math.hypot(...a) * Math.hypot(...b))) * 180) / Math.PI;
  };
  const sub = (a: readonly [number, number], b: readonly [number, number]): [number, number] => [a[0] - b[0], a[1] - b[1]];
  for (const story of [STORIES[0], STORIES[8]]) {
    for (const phase of PHASES) {
      it(`${story.id} / ${phase}: SNA, SNB, SN-GoGn, U1-SN and IMPA measure back to the input`, () => {
        const c = cephNumbers(story.input, phase);
        const P = cephPoints(c);
        expect(angle(sub(P.S, P.N), sub(P.A, P.N))).toBeCloseTo(c.sna, 3);
        expect(angle(sub(P.S, P.N), sub(P.B, P.N))).toBeCloseTo(c.snb, 3);
        const sn = sub(P.N, P.S);
        const mp = sub(P.Gn, P.Go);
        expect(angle(sn, mp)).toBeCloseTo(c.sngogn, 3);
        // upper incisor: angle between SN (towards N) and the tooth axis from the apex to the tip, read as the standard "U1 to SN"
        expect(180 - angle(sn, sub(P.U1tip, P.U1apex))).toBeCloseTo(c.u1sn, 3);
        // lower incisor to the mandibular plane
        const ax = sub(P.L1tip, P.L1apex);
        expect(180 - angle([-mp[0], -mp[1]], ax)).toBeCloseTo(180 - (180 - (180 - c.impa)), 3);
      });
    }
  }
  it('a Class II input puts B behind A, a Class III input puts B in front', () => {
    const II = cephPoints(cephNumbers(STORIES[0].input, 'before'));
    const III = cephPoints(cephNumbers(STORIES[8].input, 'before'));
    expect(II.A[0] - II.B[0]).toBeGreaterThan(5);
    expect(III.A[0] - III.B[0]).toBeLessThan(2);
  });
  it('the numbers are written on the picture', () => {
    const svg = drawing('ceph', 'before', STORIES[0].input, 'en').svg;
    expect(svg).toContain('SNA 83');
    expect(svg).toContain('SNB 77');
    expect(svg).toContain('ANB 6');
  });
});

describe('colours and findings change the picture', () => {
  it('whiteness changes the tooth colours', () => {
    const a = drawing('retracted', 'before', empty({ whiteness: { before: 0.1 } }), 'en').svg;
    const b = drawing('retracted', 'before', empty({ whiteness: { before: 0.9 } }), 'en').svg;
    expect(a).not.toBe(b);
  });
  it('caries and a filling add marks on the occlusal view', () => {
    const base = drawing('occlusalUpper', 'before', empty(), 'en').svg;
    const withC = drawing('occlusalUpper', 'before', { ...empty(), chart: { teeth: { '16': T(['caries.deep']), '26': T(['restoration.amalgam']) } } }, 'en').svg;
    expect(withC.length).toBeGreaterThan(base.length);
    expect(withC).toContain('ocDeep');
    expect(withC).toContain('amalgamO');
  });
  it('braces, aligners, retainers and splints draw something', () => {
    for (const appliance of ['braces', 'aligner', 'retainer', 'splint'] as const) {
      const plain = drawing('retracted', 'during', empty(), 'en').svg;
      const withA = drawing('retracted', 'during', empty({ appliance: { during: appliance } }), 'en').svg;
      // a bonded retainer sits behind the teeth: it shows in the occlusal view only
      if (appliance !== 'retainer') expect(withA).not.toBe(plain);
      const occ = drawing('occlusalUpper', 'during', empty({ appliance: { during: appliance } }), 'en').svg;
      expect(occ).not.toBe(drawing('occlusalUpper', 'during', empty(), 'en').svg);
    }
  });
  it('every lesion kind and site draws', () => {
    for (const kind of ['whiteNet', 'ulcer', 'redPatch', 'whitePlaque'] as const)
      for (const site of ['buccal', 'gingiva', 'tongue', 'palate'] as const)
        expect(() => drawing('lesion', 'before', empty({ lesion: { kind, site, size: 10 } }), 'en')).not.toThrow();
  });
  it('profile follows the face data', () => {
    const a = drawing('profile', 'before', empty({ face: { profile: 'convex', mandible: 'retrognathic' } }), 'en').svg;
    const b = drawing('profile', 'before', empty({ face: { profile: 'concave', mandible: 'prognathic' } }), 'en').svg;
    expect(a).not.toBe(b);
  });
});

describe('the contact sheet', () => {
  it('builds for every story in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const html = buildSheet({ lang, only: [STORIES[1].id, EXTRA_LESIONS[0].id] });
      expect(html).toContain('<svg');
      expect(html).toContain(lang === 'ar' ? 'dir="rtl"' : 'dir="ltr"');
    }
  });
});

describe('render', () => {
  it('importing the renderer does nothing and exposes the functions', async () => {
    const m = await import('./render');
    expect(typeof m.rasterize).toBe('function');
    expect(typeof m.drawingFile).toBe('function');
  });
});
