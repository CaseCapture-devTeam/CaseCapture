import { describe, expect, it } from 'vitest';
import {
  MOUTH_MAP_CSS,
  MOUTH_MAP_VIEW_CSS,
  editorHitArea,
  editorMaxInward,
  hitArea,
  mouthGeometry,
  mouthGuides,
  mouthLayout,
  mouthMapSvg,
  mouthNumberAt,
  mouthRows,
  mouthViewCss,
  toothFootprint,
  bracketPath,
  type MouthMapTooth,
} from './mouthMap';
import { ARCH_ORDER, PERMANENT_FDI, PRIMARY_FDI, type Dentition, type NumberingSystem } from './numbering';

const DENTITIONS: Dentition[] = ['permanent', 'primary', 'mixed'];
const teethOf = (d: Dentition): string[] => (d === 'permanent' ? [...PERMANENT_FDI] : d === 'primary' ? [...PRIMARY_FDI] : [...PERMANENT_FDI, ...PRIMARY_FDI]);
const tooth = (today: MouthMapTooth['today'], start = false, end = false, aria = 'Tooth'): MouthMapTooth => ({ today, start, end, aria });
const listedOf = (items: Record<string, MouthMapTooth['today']>) => new Map(Object.entries(items).map(([f, today]) => [f, tooth(today, false, false, `Tooth ${f}: ${today}`)] as const));
const map = (dentition: Dentition, listed: ReadonlyMap<string, MouthMapTooth>, system: NumberingSystem = 'FDI') =>
  mouthMapSvg({ system, dentition, listed, label: 'Your teeth', right: 'Your right', left: 'Your left' });
const links = (svg: string) => [...svg.matchAll(/<a tabindex="0" href="#t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]);
const groupOf = (svg: string, fdi: string) => svg.slice(svg.indexOf(`href="#t${fdi}"`), svg.indexOf('</a>', svg.indexOf(`href="#t${fdi}"`)));
const numbers = (svg: string) => [...svg.matchAll(/<text class="n" x="([\d.-]+)" y="([\d.-]+)">([^<]*)<\/text>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), text: m[3]! }));

type Poly = [number, number][];
function inside(poly: Poly, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Walks a grid over the map and counts the points that lie inside more than one of the polygons. */
function overlaps(polys: Poly[], w: number, h: number, step = 1.5): number {
  const boxes = polys.map((p) => ({ x0: Math.min(...p.map((q) => q[0])), x1: Math.max(...p.map((q) => q[0])), y0: Math.min(...p.map((q) => q[1])), y1: Math.max(...p.map((q) => q[1])) }));
  let bad = 0;
  for (let y = 0.37; y < h; y += step) {
    for (let x = 0.41; x < w; x += step) {
      let n = 0;
      for (let i = 0; i < polys.length && n < 2; i++) {
        const b = boxes[i]!;
        if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && inside(polys[i]!, x, y)) n++;
      }
      if (n > 1) bad++;
    }
  }
  return bad;
}
/** A small deterministic random generator, so the "any set of listed teeth" tests are repeatable. */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
const scenarios = (d: Dentition): Set<string>[] => {
  const all = teethOf(d);
  const out: Set<string>[] = [new Set(all), new Set(all.filter((_, i) => i % 2 === 0)), new Set(all.filter((_, i) => i % 3 === 0)), new Set()];
  const r = rng(7);
  for (let k = 0; k < 6; k++) out.push(new Set(all.filter(() => r() < 0.3 + k * 0.1)));
  return out;
};

describe('mouthLayout', () => {
  it.each(DENTITIONS)('places every tooth of the %s dentition once, inside a map 320 units wide', (d) => {
    const lay = mouthLayout(d);
    expect(lay.w).toBe(320);
    expect(Object.keys(lay.teeth).sort()).toEqual([...teethOf(d)].sort());
    for (const t of Object.values(lay.teeth)) {
      expect(t.x).toBeGreaterThan(14);
      expect(t.x).toBeLessThan(lay.w - 14);
      expect(t.y).toBeGreaterThan(14);
      expect(t.y).toBeLessThan(lay.h - 14);
      expect(t.s1).toBeGreaterThan(t.s0);
    }
  });

  it('draws the arches as the viewer sees them: the patient’s right on the left, the upper arch above the lower, the front teeth at the outer edge', () => {
    const t = mouthLayout('permanent').teeth;
    for (const [a, b, c, d] of [['18', '11', '21', '28'], ['48', '41', '31', '38']] as const) {
      expect(t[a]!.x).toBeLessThan(t[b]!.x);
      expect(t[b]!.x).toBeLessThan(t[c]!.x);
      expect(t[c]!.x).toBeLessThan(t[d]!.x);
    }
    const upper = ARCH_ORDER.permanent.upper.map((f) => t[f]!);
    const lower = ARCH_ORDER.permanent.lower.map((f) => t[f]!);
    expect(Math.max(...upper.map((p) => p.y))).toBeLessThan(Math.min(...lower.map((p) => p.y)));
    expect(Math.min(...upper.map((p) => p.y))).toBe(t['11']!.y);
    expect(Math.max(...lower.map((p) => p.y))).toBe(t['41']!.y);
    expect(t['11']!.y).toBe(t['21']!.y);
    expect(mouthLayout('primary').teeth['55']!.x).toBeLessThan(mouthLayout('primary').teeth['51']!.x);
    expect(mouthLayout('primary').teeth['51']!.x).toBeLessThan(mouthLayout('primary').teeth['65']!.x);
  });

  it('gives equal slots along the arch: about 30.9 units for the permanent teeth, 42.8 for the primary ones', () => {
    const p = mouthLayout('permanent').teeth;
    expect(p['16']!.s1 - p['16']!.s0).toBeGreaterThan(30);
    expect(p['16']!.s1 - p['16']!.s0).toBeLessThan(32);
    const c = mouthLayout('primary').teeth;
    expect(c['54']!.s1 - c['54']!.s0).toBeGreaterThan(42);
  });

  it('puts the primary teeth of a mixed dentition on an inner ring, each under its successor', () => {
    const t = mouthLayout('mixed').teeth;
    expect(t['16']!.ring).toBe(0);
    expect(t['55']!.ring).toBe(1);
    expect([t['55']!.s0, t['55']!.s1]).toEqual([t['15']!.s0, t['15']!.s1]);
    expect([t['61']!.s0, t['61']!.s1]).toEqual([t['21']!.s0, t['21']!.s1]);
    // Inside the arch: the inner tooth of the upper arch is below its successor, the one of the lower arch above it.
    expect(t['51']!.y).toBeGreaterThan(t['11']!.y);
    expect(t['81']!.y).toBeLessThan(t['41']!.y);
  });

  it.each(DENTITIONS)('keeps the offsets of the touch areas below the smallest radius of curvature (%s)', (d) => {
    const g = mouthGeometry(d);
    expect(g.minRadius).toBeGreaterThan(60);
    expect(g.maxInward).toBeLessThan(g.minRadius);
  });
});

describe('hitArea', () => {
  it.each(DENTITIONS)('keeps every wedge inside the map and no two wedges overlap, whichever teeth are listed (%s)', (d) => {
    const lay = mouthLayout(d);
    for (const set of scenarios(d)) {
      const polys: Poly[] = [];
      for (const f of set) {
        const hit = hitArea(d, f, set);
        for (const [x, y] of hit.points) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(lay.w);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(lay.h);
        }
        polys.push(hit.points);
      }
      expect(overlaps(polys, lay.w, lay.h)).toBe(0);
    }
  });

  it('gives the permanent teeth a wedge at least 30 along and 44 across, the primary teeth at least 42 along', () => {
    const all = new Set(PERMANENT_FDI);
    for (const f of PERMANENT_FDI) {
      const h = hitArea('permanent', f, all);
      expect(h.along).toBeGreaterThanOrEqual(30);
      expect(h.radial).toBeGreaterThanOrEqual(44);
    }
    const kids = new Set(PRIMARY_FDI);
    for (const f of PRIMARY_FDI) {
      const h = hitArea('primary', f, kids);
      expect(h.along).toBeGreaterThanOrEqual(42);
      expect(h.radial).toBeGreaterThanOrEqual(44);
    }
  });

  it('grows the wedge of a lone listed tooth to about 46 units along the arch, in every dentition', () => {
    for (const [d, f] of [['permanent', '16'], ['permanent', '11'], ['permanent', '18'], ['permanent', '48'], ['primary', '54'], ['primary', '61'], ['mixed', '26'], ['mixed', '54'], ['mixed', '71']] as const) {
      const h = hitArea(d, f, new Set([f]));
      expect(h.along, `${d} ${f}`).toBeGreaterThanOrEqual(44);
      expect(h.radial, `${d} ${f}`).toBeGreaterThanOrEqual(44);
    }
  });

  it('grows into the one free side of a tooth whose other neighbour is listed, and keeps its own slot between two listed neighbours', () => {
    expect(hitArea('permanent', '15', new Set(['15', '16'])).along).toBeGreaterThanOrEqual(44);
    expect(hitArea('permanent', '15', new Set(['14', '15', '16'])).along).toBeCloseTo(mouthLayout('permanent').teeth['15']!.s1 - mouthLayout('permanent').teeth['15']!.s0, 0);
    expect(hitArea('permanent', '11', new Set(['11', '21'])).along).toBeGreaterThanOrEqual(44);
  });

  it('only grows a tooth that is listed', () => {
    const slot = mouthLayout('permanent').teeth['16']!;
    expect(hitArea('permanent', '16', new Set()).along).toBeCloseTo(slot.s1 - slot.s0, 0);
  });

  it('puts the primary wedges of a mixed dentition inside the arch, clear of the permanent ones, with room across', () => {
    const set = new Set(teethOf('mixed'));
    expect(hitArea('mixed', '54', set).radial).toBeGreaterThanOrEqual(44);
    expect(hitArea('mixed', '14', set).radial).toBeGreaterThanOrEqual(44);
  });
});

describe('mouthMapSvg', () => {
  it('makes every listed tooth one link to its panel with its own escaped accessible name, and nothing else a link', () => {
    const { svg } = map('permanent', listedOf({ '16': 'done', '26': 'now', '36': 'planned' }));
    expect(links(svg)).toEqual([['16', 'Tooth 16: done'], ['26', 'Tooth 26: now'], ['36', 'Tooth 36: planned']]);
    expect((svg.match(/<a /g) ?? []).length).toBe(3);
    const evil = mouthMapSvg({ system: 'FDI', dentition: 'permanent', listed: new Map([['16', tooth('done', false, false, 'a "quoted" <b>')]]), label: '<x>', right: '<r>', left: 'L&' });
    expect(evil.svg).not.toMatch(/<b>|<x>|<r>/);
    expect(evil.svg).toContain('&lt;b&gt;');
    expect(evil.svg).toContain('L&amp;');
  });

  it('puts an id prefix before the `t` of every link, so a page that holds the map twice can give each copy its own panels; the numbers stay the same', () => {
    const listed = listedOf({ '16': 'done', '26': 'now' });
    const base = { system: 'FDI' as const, dentition: 'permanent' as const, listed, label: 'Your teeth', right: 'Your right', left: 'Your left' };
    const plain = mouthMapSvg(base).svg;
    const prefixed = mouthMapSvg({ ...base, idPrefix: 'ar-' }).svg;
    expect([...prefixed.matchAll(/<a tabindex="0" href="#([^"]*)"/g)].map((m) => m[1])).toEqual(['ar-t16', 'ar-t26']);
    expect([...plain.matchAll(/<a tabindex="0" href="#([^"]*)"/g)].map((m) => m[1])).toEqual(['t16', 't26']);
    expect(prefixed.replaceAll('#ar-t', '#t')).toBe(plain);
  });

  it('keeps each link to one wedge, one shape, its marks and its number', () => {
    const g = groupOf(map('permanent', listedOf({ '16': 'done' })).svg, '16');
    expect((g.match(/class="hit"/g) ?? []).length).toBe(1);
    expect((g.match(/class="cr"/g) ?? []).length).toBe(1);
    expect(g).toContain('m-tick');
    expect(g).toContain('m-dot');
    expect(g).toContain('m-dia');
    expect(g).toContain('>16</text>');
  });

  it('leaves the other teeth plain, hidden from screen readers and without a wedge', () => {
    const { svg } = map('permanent', listedOf({ '16': 'done' }));
    expect((svg.match(/<g class="u" aria-hidden="true">/g) ?? []).length).toBe(31);
    expect((svg.match(/class="hit"/g) ?? []).length).toBe(1);
  });

  it('carries the three sets of classes: marked at the start, today’s state, marked in the plan', () => {
    const listed = new Map<string, MouthMapTooth>([
      ['16', tooth('done', true, true)],
      ['26', tooth('now', true, false)],
      ['36', tooth('planned', false, true)],
      ['46', tooth('done', false, false)],
    ]);
    const { svg } = map('permanent', listed);
    const cls = (f: string) => new RegExp(`href="#t${f}"[^>]*><g class="([^"]*)"`).exec(svg)![1];
    expect(cls('16')).toBe('th a1 b-done c1');
    expect(cls('26')).toBe('th a1 b-now');
    expect(cls('36')).toBe('th b-plan c1');
    expect(cls('46')).toBe('th b-done');
  });

  it.each([
    ['permanent', 32],
    ['primary', 20],
    ['mixed', 52],
  ] as const)('draws the %s dentition (%s numbered teeth when none is listed, apart from the inner ring)', (d, n) => {
    const all = new Map(teethOf(d).map((f) => [f, tooth('planned')] as const));
    const { svg } = map(d, all);
    expect(links(svg)).toHaveLength(n);
    expect(numbers(svg)).toHaveLength(n);
  });

  it('numbers only the listed teeth of the inner ring of a mixed dentition', () => {
    const { svg } = map('mixed', listedOf({ '55': 'now' }));
    const texts = numbers(svg).map((x) => x.text);
    expect(texts).toContain('55');
    expect(texts).not.toContain('54');
    expect(texts).toContain('15');
  });

  it.each(DENTITIONS)('keeps every tooth, number and wedge inside the viewBox (%s)', (d) => {
    const set = new Set(teethOf(d));
    const { svg, w, h } = map(d, new Map([...set].map((f) => [f, tooth('now')] as const)));
    const lay = mouthLayout(d);
    expect([w, h]).toEqual([lay.w, lay.h]);
    for (const n of numbers(svg)) {
      expect(n.x).toBeGreaterThan(9);
      expect(n.x).toBeLessThan(w - 9);
      expect(n.y).toBeGreaterThan(8);
      expect(n.y).toBeLessThan(h - 3);
    }
    for (const t of Object.values(lay.teeth)) expect(t.x).toBeGreaterThan(20);
  });

  it('is always left to right: the right word on the left, the left word on the right, 18 to 28 and 48 to 38', () => {
    const { svg, w } = map('permanent', new Map());
    const at = (re: RegExp) => Number(re.exec(svg)![1]);
    expect(at(/<text class="rl" aria-hidden="true" x="([\d.]+)"[^>]*>Your right</)).toBeLessThan(w / 2);
    expect(at(/<text class="rl re" aria-hidden="true" x="([\d.]+)"[^>]*>Your left</)).toBeGreaterThan(w / 2);
    const x = (n: string) => numbers(svg).find((t) => t.text === n)!.x;
    expect(x('18')).toBeLessThan(x('11'));
    expect(x('11')).toBeLessThan(x('21'));
    expect(x('21')).toBeLessThan(x('28'));
    expect(x('48')).toBeLessThan(x('41'));
    expect(x('31')).toBeLessThan(x('38'));
  });

  it('writes the numbers in the dentist’s numbering system, with Palmer brackets', () => {
    const one = listedOf({ '16': 'done' });
    expect(numbers(map('permanent', one, 'Universal').svg).map((n) => n.text)).toContain('3');
    expect(map('permanent', one).svg).not.toContain('class="br"');
    const palmer = map('permanent', one, 'Palmer').svg;
    expect((palmer.match(/class="br"/g) ?? []).length).toBe(32);
    expect(numbers(palmer).map((n) => n.text)).toContain('6');
    expect(numbers(map('primary', new Map(), 'Universal').svg).map((n) => n.text)).toContain('A');
    expect(numbers(map('permanent', one).svg).find((n) => n.text === '16')).toBeTruthy();
  });

  it('is well-formed, script-free and uses nothing but classes for colour', () => {
    for (const d of DENTITIONS) {
      const { svg } = map(d, new Map(teethOf(d).filter((_, i) => i % 4 === 0).map((f) => [f, tooth('done', true, true)] as const)), 'Palmer');
      expect(svg).not.toMatch(/<script|\son\w+=|javascript:|min-width|style=|url\(/i);
      expect(svg.replace(/href="#t\d\d"/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(svg).not.toMatch(/href="(?!#t)/);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
      expect(doc.documentElement.getAttribute('viewBox')).toBe(`0 0 ${mouthLayout(d).w} ${mouthLayout(d).h}`);
      expect(doc.documentElement.hasAttribute('width')).toBe(false);
    }
  });

  it('stays under 14 KB for 32 teeth with 12 of them listed', () => {
    const twelve = ['11', '13', '16', '18', '21', '24', '26', '31', '33', '36', '43', '47'];
    const { svg } = map('permanent', new Map(twelve.map((f) => [f, tooth('done', true, true, `Tooth ${f}, upper right first molar: done`)] as const)));
    expect(svg.length).toBeLessThan(14 * 1024);
  });
});

describe('the CSS', () => {
  const ALLOWED = /^--(card|ink|ink2|line|track|accent|accent-fill|on-accent|ok|ok-soft|now-soft|bg|warn|warn-soft)$/;
  const all = MOUTH_MAP_CSS + MOUTH_MAP_VIEW_CSS;

  it('puts the selector prefix of each view in front of every view rule', () => {
    const css = mouthViewCss({ start: '#mv-start:checked~.mwrap', plan: '#mv-plan:checked~.mwrap' });
    expect(css).toContain('#mv-start:checked~.mwrap .mouth .th.a1 .cr');
    expect(css).toContain('#mv-plan:checked~.mwrap .mouth .th.c1 .cr');
    for (const line of css.split('\n').filter(Boolean)) expect(line).toMatch(/^#mv-(start|plan):checked~\.mwrap \.mouth /);
    expect(MOUTH_MAP_VIEW_CSS).toContain('.view-start .mouth');
    expect(MOUTH_MAP_VIEW_CSS).toContain('.view-plan .mouth');
  });

  it('draws TODAY with the base rules alone, so the patient sees it even if a view switch fails', () => {
    expect(MOUTH_MAP_CSS).toMatch(/\.b-done \.cr\{[^}]*fill:var\(--ok\)/);
    expect(MOUTH_MAP_CSS).toMatch(/\.b-now \.cr\{[^}]*fill:var\(--accent-fill\)/);
    expect(MOUTH_MAP_CSS).toMatch(/\.b-plan \.cr\{[^}]*stroke-dasharray/);
    expect(MOUTH_MAP_CSS).not.toMatch(/\.a1|\.c1/);
  });

  it('marks the three views without colour alone: a diamond at the start, a tick and a dot today, an outlined tick in the plan', () => {
    expect(MOUTH_MAP_CSS).toMatch(/\.b-done \.m-tick\{display:inline/);
    expect(MOUTH_MAP_CSS).toMatch(/\.b-now \.m-dot\{display:inline/);
    expect(MOUTH_MAP_VIEW_CSS).toMatch(/\.view-start \.mouth \.th\.a1 \.m-dia\{display:inline/);
    expect(MOUTH_MAP_VIEW_CSS).toMatch(/\.view-plan \.mouth \.th\.c1 \.m-tick\{display:inline/);
    expect(MOUTH_MAP_VIEW_CSS).toMatch(/\.view-plan \.mouth \.th\.c1 \.cr\{fill:var\(--ok-soft\)/);
  });

  it('uses only the page’s variables, the two amber fallbacks as the only hex colours, and nothing the sandboxed page cannot take', () => {
    for (const m of all.matchAll(/var\((--[a-z0-9-]+)/g)) expect(m[1]).toMatch(ALLOWED);
    expect(all.replace(/var\(--warn(-soft)?,#[0-9a-f]{6,8}\)/gi, '')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(all).not.toMatch(/:has\(|url\(|gradient|[^-]\b(left|right):/i);
    expect(all).toContain('.mwrap{direction:ltr}');
  });

  it('pulses the halo of today’s tooth three times and slows it for gentle motion, switches it off when Motion is Off and in the other views', () => {
    expect(MOUTH_MAP_CSS).toMatch(/\.b-now \.hit\{animation:mm-halo 1\.6s ease-in-out 3\}/);
    // gentle where the device asks for less motion (1.6 times slower), off only when Motion is Off
    expect(MOUTH_MAP_CSS).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.mouth \.b-now \.hit\{animation-duration:2\.56s\}\}/);
    expect(MOUTH_MAP_CSS).toMatch(/html\[data-motion=off\] \.mouth \.hit\{animation:none!important\}/);
    expect(MOUTH_MAP_CSS).toMatch(/@keyframes mm-halo\{[^}]*opacity:0[^}]*\}[^}]*opacity:\.6/);
    expect(MOUTH_MAP_VIEW_CSS).toMatch(/\.view-start \.mouth \.th \.hit\{animation:none\}/);
    expect(MOUTH_MAP_VIEW_CSS).toMatch(/\.view-plan \.mouth \.th \.hit\{animation:none\}/);
  });
});

describe('editorHitArea', () => {
  it.each(DENTITIONS)('covers every tooth of the %s dentition, inside the map, with no two areas overlapping', (d) => {
    const lay = mouthLayout(d);
    const polys: Poly[] = [];
    for (const f of teethOf(d)) {
      const hit = editorHitArea(d, f);
      for (const [x, y] of hit.points) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(lay.w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(lay.h);
      }
      polys.push(hit.points);
    }
    expect(overlaps(polys, lay.w, lay.h, 1)).toBe(0);
  });

  it.each(DENTITIONS)('keeps the inward reach below the smallest radius of curvature (%s)', (d) => {
    expect(editorMaxInward(d)).toBeLessThan(mouthGeometry(d).minRadius);
  });

  it('puts the centre of every tooth and its number inside its own area', () => {
    for (const d of DENTITIONS) {
      const lay = mouthLayout(d);
      for (const f of teethOf(d)) {
        const poly = editorHitArea(d, f).points;
        const t = lay.teeth[f]!;
        const n = mouthNumberAt(d, f);
        expect(inside(poly, t.x, t.y)).toBe(true);
        expect(inside(poly, n.x, n.y)).toBe(true);
      }
    }
  });

  it('is at least 44 px deep for every permanent tooth when the map is drawn 330 px wide, and 40 px for the inner ring', () => {
    const px = 330 / 320;
    for (const f of PERMANENT_FDI) {
      expect(editorHitArea('permanent', f).radial * px).toBeGreaterThanOrEqual(44);
      expect(editorHitArea('mixed', f).radial * px).toBeGreaterThanOrEqual(44);
    }
    for (const f of PRIMARY_FDI) {
      expect(editorHitArea('primary', f).radial * px).toBeGreaterThanOrEqual(44);
      expect(editorHitArea('mixed', f).radial * px).toBeGreaterThanOrEqual(40);
    }
  });

  it('keeps a tooth to its own slot along the arch (no growing into a free neighbour)', () => {
    for (const f of PERMANENT_FDI) {
      const a = editorHitArea('permanent', f);
      expect(a.along).toBeCloseTo(mouthLayout('permanent').teeth[f]!.s1 - mouthLayout('permanent').teeth[f]!.s0, 1);
    }
  });

  it('gives the inner ring of a mixed dentition areas that start where the outer ring ends', () => {
    for (const f of PRIMARY_FDI) expect(editorHitArea('mixed', f).to).toBeLessThan(0);
    for (const f of PERMANENT_FDI) expect(editorHitArea('mixed', f).from).toBeGreaterThan(editorHitArea('mixed', '51').to - 1);
  });
});

describe('the pieces the editor chart draws with', () => {
  it('gives the size of a crown seen from above (a primary tooth is smaller)', () => {
    expect(toothFootprint('16').w).toBeGreaterThan(toothFootprint('11').w);
    expect(toothFootprint('55').w).toBeLessThan(toothFootprint('16').w);
    expect(toothFootprint('11')).toEqual({ w: 24, h: 14 });
  });
  it('lists the rows from top to bottom: the inner ring of a mixed dentition sits between the arches', () => {
    expect(mouthRows('permanent').map((r) => r.length)).toEqual([16, 16]);
    expect(mouthRows('primary').map((r) => r.length)).toEqual([10, 10]);
    expect(mouthRows('mixed').map((r) => r.length)).toEqual([16, 10, 10, 16]);
    expect(mouthRows('mixed')[1]![0]).toBe('55');
  });
  it('puts the numbers outside the arch and the guides inside the map', () => {
    const lay = mouthLayout('permanent');
    expect(mouthNumberAt('permanent', '11').y).toBeLessThan(lay.teeth['11']!.y);
    expect(mouthNumberAt('permanent', '41').y).toBeGreaterThan(lay.teeth['41']!.y);
    expect(mouthNumberAt('mixed', '51').y).toBeGreaterThan(mouthLayout('mixed').teeth['51']!.y);
    const g = mouthGuides('mixed');
    expect(g.x).toBe(160);
    expect(g.top).toBeGreaterThan(0);
    expect(g.bottom).toBeLessThan(mouthLayout('mixed').h);
    expect(g.y).toBeGreaterThan(g.top);
  });
  it('draws the Palmer bracket in the shapes of the printed chart', () => {
    expect(bracketPath('UR', 50, 20)).toBe('M42.5 23H57.5V9');
    expect(bracketPath('LL', 50, 20)).toBe('M57.5 9H42.5V23');
  });
});
