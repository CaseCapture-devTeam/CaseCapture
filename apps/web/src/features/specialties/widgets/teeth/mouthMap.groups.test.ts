import { describe, expect, it } from 'vitest';
import { GROUP_REACH, groupRuns, mouthLayout, mouthMapSvg, type MouthMapGroup, type MouthMapTooth, type MouthPoly } from './mouthMap';
import { teethOf, type Dentition } from './numbering';
import { GROUP_IDS, groupOfId, groupTeeth } from './toothGroups';

const DENTITIONS: Dentition[] = ['permanent', 'primary', 'mixed'];

function inside(poly: MouthPoly, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const insideAny = (polys: MouthPoly[], x: number, y: number): boolean => polys.some((p) => inside(p, x, y));
/** How many grid points lie inside both sets of polygons. */
function shared(a: MouthPoly[], b: MouthPoly[], w: number, h: number, step = 1.5): number {
  let n = 0;
  for (let y = 0.37; y < h; y += step) for (let x = 0.41; x < w; x += step) if (insideAny(a, x, y) && insideAny(b, x, y)) n++;
  return n;
}
const hitsOf = (d: Dentition, id: (typeof GROUP_IDS)[number]): MouthPoly[] => groupRuns(d, groupTeeth(groupOfId(id), d)).map((r) => r.hit);
const group = (id: MouthMapGroup['id'], d: Dentition, today: MouthMapGroup['today'] = 'planned'): MouthMapGroup => ({ id, teeth: groupTeeth(groupOfId(id as (typeof GROUP_IDS)[number]), d), today, start: true, end: true, aria: `Group ${id}` });
const tooth = (today: MouthMapTooth['today']): MouthMapTooth => ({ today, start: true, end: true, aria: 'Tooth' });

describe('the bands of a group', () => {
  it.each(DENTITIONS)('stay inside the %s map, with room for the badge, for every group', (d) => {
    const lay = mouthLayout(d);
    for (const id of GROUP_IDS) {
      const runs = groupRuns(d, groupTeeth(groupOfId(id), d));
      expect(runs.length, id).toBeGreaterThan(0);
      for (const r of runs) {
        for (const [x, y] of [...r.band, ...r.hit]) {
          expect(x, `${id} x`).toBeGreaterThanOrEqual(0);
          expect(x, `${id} x`).toBeLessThanOrEqual(lay.w);
          expect(y, `${id} y`).toBeGreaterThanOrEqual(0);
          expect(y, `${id} y`).toBeLessThanOrEqual(lay.h);
        }
        if (r.badge) {
          const m = GROUP_REACH.badgeR + 3;
          expect(r.badge.x).toBeGreaterThan(m);
          expect(r.badge.x).toBeLessThan(lay.w - m);
          expect(r.badge.y).toBeGreaterThan(m);
          expect(r.badge.y).toBeLessThan(lay.h - m);
        }
      }
    }
  });

  it.each(DENTITIONS)('give a group one badge per arch, on the outer ring, clear of every tooth of the %s chart', (d) => {
    const lay = mouthLayout(d);
    for (const id of GROUP_IDS) {
      const runs = groupRuns(d, groupTeeth(groupOfId(id), d));
      const badges = runs.filter((r) => r.badge);
      const archs = new Set(runs.map((r) => r.arch));
      expect(badges.map((r) => r.arch).sort(), id).toEqual([...archs].sort());
      for (const r of badges) {
        // a crown is at most 15 from its centre, the badge 9: nothing may touch
        for (const t of Object.values(lay.teeth)) expect(Math.hypot(t.x - r.badge!.x, t.y - r.badge!.y), `${id} badge near a tooth`).toBeGreaterThan(GROUP_REACH.badgeR + 15);
      }
    }
  });

  it.each(DENTITIONS)('have a touch area that holds the centre of every tooth of the group and of no tooth outside it (%s)', (d) => {
    const lay = mouthLayout(d);
    for (const id of GROUP_IDS) {
      const mine = new Set(groupTeeth(groupOfId(id), d));
      const polys = hitsOf(d, id);
      for (const [fdi, t] of Object.entries(lay.teeth)) expect(insideAny(polys, t.x, t.y), `${id} / ${fdi}`).toBe(mine.has(fdi));
    }
  });

  it.each(DENTITIONS)('never overlap the touch areas of a group that shares no tooth with them: the arches, and the four quarters (%s)', (d) => {
    const { w, h } = mouthLayout(d);
    const pairs: Array<[(typeof GROUP_IDS)[number], (typeof GROUP_IDS)[number]]> = [
      ['upper', 'lower'],
      ['UR', 'UL'],
      ['UR', 'LR'],
      ['UR', 'LL'],
      ['UL', 'LR'],
      ['UL', 'LL'],
      ['LR', 'LL'],
    ];
    for (const [a, b] of pairs) expect(shared(hitsOf(d, a), hitsOf(d, b), w, h), `${a} / ${b}`).toBe(0);
  });

  it('are made of one run for an arch or a quarter and two runs for the whole mouth, and a mixed chart adds an inner run for each arch', () => {
    expect(groupRuns('permanent', groupTeeth(groupOfId('upper'), 'permanent'))).toHaveLength(1);
    expect(groupRuns('permanent', groupTeeth(groupOfId('UR'), 'permanent'))).toHaveLength(1);
    expect(groupRuns('permanent', groupTeeth(groupOfId('whole'), 'permanent'))).toHaveLength(2);
    expect(groupRuns('mixed', groupTeeth(groupOfId('upper'), 'mixed')).map((r) => r.ring)).toEqual([0, 1]);
    expect(groupRuns('mixed', groupTeeth(groupOfId('whole'), 'mixed'))).toHaveLength(4);
  });

  it('cover the crowns of the teeth with a little to spare, and no more than the numbers outside', () => {
    expect(GROUP_REACH.band.out).toBeGreaterThan(15);
    expect(-GROUP_REACH.band.in).toBeGreaterThan(15);
    expect(GROUP_REACH.hit.out).toBeGreaterThan(23 + 5);
  });
});

describe('the map with a group', () => {
  const map = (d: Dentition, groups: MouthMapGroup[], listed = new Map<string, MouthMapTooth>()) => mouthMapSvg({ system: 'FDI', dentition: d, listed, groups, label: 'Your teeth', right: 'Your right', left: 'Your left', idPrefix: 'en-' }).svg;

  it.each(DENTITIONS)('draws a group as one link and its teeth as plain shapes (%s)', (d) => {
    const svg = map(d, [group('upper', d)]);
    expect([...svg.matchAll(/<a /g)]).toHaveLength(1);
    expect(svg).toContain('<a class="gl" tabindex="0" href="#en-g-upper" aria-label="Group upper">');
    expect(svg.match(/class="gband"/g)).toHaveLength(d === 'mixed' ? 2 : 1);
    expect(svg).not.toMatch(/href="#en-t\d\d"/);
    expect(svg.match(/<g class="u" aria-hidden="true">/g)).toHaveLength(teethOf(d).length);
  });

  it('draws a listed tooth of the group over its band, after it, as its own link', () => {
    const svg = map('permanent', [group('upper', 'permanent'), group('whole', 'permanent', 'done')].reverse(), new Map([['16', tooth('done')]]));
    expect(svg.indexOf('href="#en-g-upper"')).toBeLessThan(svg.indexOf('href="#en-t16"'));
    expect(svg.indexOf('href="#en-g-whole"')).toBeLessThan(svg.indexOf('href="#en-t16"'));
    // the badges lie over the teeth, and take no tap
    expect(svg.indexOf('class="gbd')).toBeGreaterThan(svg.indexOf('href="#en-t16"'));
  });

  it('keeps the classes of the three views on a group, as on a tooth', () => {
    expect(map('permanent', [group('lower', 'permanent', 'done')])).toContain('<g class="th gb a1 b-done c1">');
    expect(map('permanent', [{ ...group('lower', 'permanent', 'now'), start: false, end: false }])).toContain('<g class="th gb b-now">');
  });

  it('is well-formed, script-free, and small even for the whole mouth with its arches and quarters', () => {
    for (const d of DENTITIONS) {
      const svg = map(d, GROUP_IDS.map((id) => group(id, d)));
      expect(svg).not.toMatch(/<script|\son\w+=|javascript:|style=|url\(/i);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
      expect(svg.length, d).toBeLessThan(40 * 1024);
    }
  });

  it('is the same drawing as before when there is no group', () => {
    const none = mouthMapSvg({ system: 'FDI', dentition: 'permanent', listed: new Map([['16', tooth('done')]]), label: 'x', right: 'r', left: 'l' }).svg;
    const empty = mouthMapSvg({ system: 'FDI', dentition: 'permanent', listed: new Map([['16', tooth('done')]]), groups: [], label: 'x', right: 'r', left: 'l' }).svg;
    expect(empty).toBe(none);
    expect(none).not.toContain('gband');
  });
});
