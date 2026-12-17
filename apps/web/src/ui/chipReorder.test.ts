import { describe, expect, it } from 'vitest';
import { REST_RADIUS, autoScrollDelta, cancelsLongPress, indexFromPoint, keyboardTarget, moveItem, resolveSlot, shouldStartDrag, type Box } from './chipReorder';
import { GAP, feed, oscillates, pointerGrid, reachableSlots, scenes, seeded, settle, slotAt, type Sim } from '@/test/chipLayout';

const box = (left: number, top: number, w = 50, h = 30): Box => ({ left, right: left + w, top, bottom: top + h });
/** The first few entries of a list, so a failing assertion prints a readable sample instead of thousands of lines. */
const firstFew = <T,>(xs: T[]) => xs.slice(0, 3);

describe('moveItem', () => {
  it('moves forward, backward and clamps', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, 99)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
  });
  it('does not mutate and ignores bad indexes', () => {
    const src = ['a', 'b'];
    expect(moveItem(src, 1, 1)).toEqual(['a', 'b']);
    expect(moveItem(src, 5, 0)).toEqual(['a', 'b']);
    expect(src).toEqual(['a', 'b']);
  });
});

describe('drag thresholds', () => {
  it('mouse starts after 4px, touch never via movement', () => {
    expect(shouldStartDrag('mouse', 2, 2)).toBe(false);
    expect(shouldStartDrag('mouse', 4, 0)).toBe(true);
    expect(shouldStartDrag('touch', 40, 40)).toBe(false);
    expect(shouldStartDrag('pen', 40, 40)).toBe(false); // a pen scrolls a tablet page like a finger: it holds first
  });
  it('a finger moving more than 8px cancels the long-press', () => {
    expect(cancelsLongPress(5, 5)).toBe(false);
    expect(cancelsLongPress(0, 9)).toBe(true);
  });
});

describe('indexFromPoint', () => {
  // Two rows of three chips: [0 1 2] / [3 4 5], each 50x30, 10px gaps.
  const rects = [0, 60, 120].map((x) => box(x, 0)).concat([0, 60, 120].map((x) => box(x, 40)));
  it('returns 0 for an empty list', () => expect(indexFromPoint([], 5, 5, false)).toBe(0));
  it('LTR: goes before the first sibling whose centre is ahead of the pointer', () => {
    expect(indexFromPoint(rects, 10, 10, false)).toBe(0);
    expect(indexFromPoint(rects, 100, 10, false)).toBe(2);
    expect(indexFromPoint(rects, 300, 10, false)).toBe(3); // after the last chip of row one
    expect(indexFromPoint(rects, 70, 50, false)).toBe(4);
  });
  it('picks the nearest row when the pointer is between or outside rows', () => {
    expect(indexFromPoint(rects, 10, 36, false)).toBe(3); // closer to row two
    expect(indexFromPoint(rects, 10, -50, false)).toBe(0);
    expect(indexFromPoint(rects, 300, 500, false)).toBe(6);
  });
  it('RTL: reading order runs right to left', () => {
    // DOM order 0,1,2 sits right to left: chip 0 is the rightmost.
    const rtl = [120, 60, 0].map((x) => box(x, 0));
    expect(indexFromPoint(rtl, 300, 10, true)).toBe(0);
    expect(indexFromPoint(rtl, 100, 10, true)).toBe(1);
    expect(indexFromPoint(rtl, -20, 10, true)).toBe(3);
  });
});

describe('indexFromPoint with the dragged chip (self)', () => {
  // Narrow screen: every chip fills a whole row, so the rows stack: 30px tall, 10px apart, all starting at x = 0.
  const stacked = (n: number) => Array.from({ length: n }, (_, i) => box(0, i * 40, 200));
  // The pointer moves straight down at a constant x, as a finger does.
  const down = (rects: Box[], self: Box, x: number, rtl: boolean) => {
    const seen = new Set<number>();
    for (let y = -20; y <= 200; y += 2) seen.add(indexFromPoint(rects, x, y, rtl, self));
    return [...seen].sort((p, q) => p - q);
  };

  it.each([false, true])('stacked rows: a constant x reaches every slot (rtl = %s)', (rtl) => {
    // A is lifted from the top, B and C are the other chips: A, B, C -> slots 0, 1, 2.
    const [a, b, c] = stacked(3);
    expect(down([b!, c!], a!, 100, rtl)).toEqual([0, 1, 2]);
    // A is lifted from the middle (its placeholder sits between B and C): same slots.
    expect(down([a!, c!], b!, 100, rtl)).toEqual([0, 1, 2]);
    // A is lifted from the bottom.
    expect(down([a!, b!], c!, 100, rtl)).toEqual([0, 1, 2]);
  });

  it.each([false, true])('stacked rows: the vertical middle of the nearest row decides (rtl = %s)', (rtl) => {
    const [a, b, c] = stacked(3);
    const others = [b!, c!]; // rows: B 40-70 (middle 55), C 80-110 (middle 95)
    expect(indexFromPoint(others, 100, 5, rtl, a)).toBe(0); // above B
    expect(indexFromPoint(others, 100, 54, rtl, a)).toBe(0);
    expect(indexFromPoint(others, 100, 56, rtl, a)).toBe(1);
    expect(indexFromPoint(others, 100, 94, rtl, a)).toBe(1);
    expect(indexFromPoint(others, 100, 96, rtl, a)).toBe(2);
    // x does not matter at all in a stack
    expect(indexFromPoint(others, -500, 96, rtl, a)).toBe(2);
    expect(indexFromPoint(others, 900, 54, rtl, a)).toBe(0);
  });

  it('same row: pressing the dragged chip in its lower half and not moving is not a move', () => {
    const a = box(0, 0);
    const b = box(60, 0);
    // A grabbed low at x = 10, y = 28 (lower half of a 30px row); B is the only other chip, a single-chip row.
    expect(indexFromPoint([b], 10, 28, false, a)).toBe(0);
    expect(indexFromPoint([b], 10, 29.9, false, a)).toBe(0);
    // Moving right past B's centre (85) puts A after B.
    expect(indexFromPoint([b], 100, 28, false, a)).toBe(1);
    expect(indexFromPoint([b], 86, 5, false, a)).toBe(1);
    // RTL mirrors it: B sits to the left of A there.
    const aR = box(60, 0);
    const bR = box(0, 0);
    expect(indexFromPoint([bR], 70, 28, true, aR)).toBe(0);
    expect(indexFromPoint([bR], 20, 28, true, aR)).toBe(1);
  });

  it('a multi-chip row keeps the x rule', () => {
    const [a, b, c] = [box(0, 0), box(60, 0), box(120, 0)];
    expect(indexFromPoint([b, c], 10, 28, false, a)).toBe(0);
    expect(indexFromPoint([b, c], 100, 28, false, a)).toBe(1);
    expect(indexFromPoint([b, c], 300, 5, false, a)).toBe(2);
  });

  it('a one-chip row apart from the dragged chip is decided by y, the row it sits in by x', () => {
    // Row one: A (lifted), B. Row two: C alone.
    const a = box(0, 0);
    const b = box(60, 0);
    const c = box(0, 40);
    expect(indexFromPoint([b, c], 10, 28, false, a)).toBe(0); // on A: no move
    expect(indexFromPoint([b, c], 10, 45, false, a)).toBe(1); // upper half of C: before C
    expect(indexFromPoint([b, c], 300, 58, false, a)).toBe(2); // lower half of C, any x: after C
  });

  it('below the last row the chip goes last', () => {
    const [a, b, c] = stacked(3);
    expect(indexFromPoint([b!, c!], 10, 500, false, a!)).toBe(2);
    // a last row of several chips: the x rule alone would put it at the start of that row
    const row = [box(0, 0), box(60, 0), box(120, 0), box(0, 40), box(60, 40)];
    expect(indexFromPoint(row, 10, 500, false, box(0, 80))).toBe(5);
    expect(indexFromPoint(row, 10, 71, false, box(0, 80))).toBe(5); // just under the last row's bottom (70)
    expect(indexFromPoint(row, 10, 70, false, box(0, 80))).toBe(3); // still on that row: x rule
  });

  it('without self nothing changes, including a stack and a pointer below the last row', () => {
    const [b, c] = [box(0, 40, 200), box(0, 80, 200)];
    // The old rule: nearest row, then x against the chip centre.
    expect(indexFromPoint([b, c], 10, 45, false)).toBe(0);
    expect(indexFromPoint([b, c], 150, 45, false)).toBe(1);
    expect(indexFromPoint([b, c], 10, 500, false)).toBe(1);
    expect(indexFromPoint([b, c], 150, 500, false)).toBe(2);
    expect(indexFromPoint([b, c], 10, 500, false, undefined)).toBe(1);
  });
});

describe('indexFromPoint in a wrapping list (simulated layout, the list re-flows after every answer)', () => {
  const W = 340; // a phone
  const sim = (widths: number[], held: number, rtl: boolean, listWidth = W): Sim => ({ widths, listWidth, rtl, held });

  // Named after the review findings. Each is [what it is, widths, held chip]:
  const named: [string, number[], number][] = [
    ['a lone chip below a row the held chip shares: [a B]/[D], holding a', [60, 200, 200], 0],
    ['the held chip alone above a multi-chip row: [A]/[b c]/[D], holding A', [300, 100, 100, 300], 0],
    ['a mixed layout: [A B]/[L], holding L', [100, 100, 340], 2],
  ];

  describe.each([false, true])('right-to-left = %s', (rtl) => {
    it.each(named)('%s: a pointer that rests anywhere settles, whichever slot the placeholder starts in', (_name, widths, held) => {
      const s = sim(widths, held, rtl);
      const all = scenes(s);
      const bad = pointerGrid(s, 6, 2).filter((p) => oscillates(s, all, p.x, p.y));
      expect(firstFew(bad)).toEqual([]);
      expect(bad).toHaveLength(0);
    });

    // 36 random layouts of 3 to 5 chips, 40..340px wide (short tags up to full-row names), every chip held in turn, every
    // pointer position on a grid, the placeholder starting in every slot. Seeded, so the same on every run and machine.
    const survey = () => {
      const rand = seeded(rtl ? 20260 : 20261);
      return Array.from({ length: 36 }, () => {
        const count = 3 + Math.floor(rand() * 3);
        return Array.from({ length: count }, () => 40 + Math.floor(rand() * 301));
      }).flatMap((widths) => widths.map((_, held) => sim(widths, held, rtl)));
    };

    it('survey: every slot can be reached by some pointer path, from wherever the chip was picked up', () => {
      const stuck = survey().filter((s) => reachableSlots(s, scenes(s), pointerGrid(s, 14, 5)).size !== s.widths.length);
      expect(firstFew(stuck.map((s) => `${s.widths.join(',')} hold ${s.held}`))).toEqual([]);
    }, 30_000);

    it('survey: the rule alone leaves a resting pointer flip-flopping only in a rare re-flow case (under 0.05% of positions)', () => {
      let positions = 0;
      let flipping = 0;
      for (const s of survey()) {
        const all = scenes(s);
        const pts = pointerGrid(s, 14, 5);
        positions += pts.length;
        flipping += pts.filter((p) => oscillates(s, all, p.x, p.y)).length;
      }
      expect(positions).toBeGreaterThan(50_000);
      expect(flipping / positions).toBeLessThan(0.0005);
    }, 30_000);

    // The heaviest survey (every pointer position x every start slot x a series of events): about 1.5 s alone, 3 to 4 s while the
    // whole suite runs, so it gets room well beyond vitest's 5 s default instead of failing on a busy machine.
    it('survey: with the rest guard no resting or trembling pointer ever flip-flops, and the guard never changes where the rule settles by itself', () => {
      let cases = 0;
      const unstable: string[] = [];
      const moved: string[] = [];
      for (const s of survey().slice(0, 48)) {
        const all = scenes(s);
        for (const p of pointerGrid(s, 24, 10)) {
          const tremble = [p, { x: p.x + 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x + 1, y: p.y + 1 }];
          const shaking = Array.from({ length: 20 }, (_, k) => tremble[k % 4]!);
          for (let from = 0; from < s.widths.length; from += 1) {
            cases += 1;
            const label = `${s.widths.join(',')} hold ${s.held} from ${from} at ${p.x},${p.y}`;
            // slots[9] is where 10 events leave the chip, slots[19] where 20 do: one run answers both
            const resting = feed(s, all, from, Array(20).fill(p)).slots;
            const rested = resting[9]!;
            // keep going: not one more change, however long the pointer rests or trembles
            if (resting[19] !== rested) unstable.push(label);
            const trembling = feed(s, all, from, shaking).slots;
            if (trembling[19] !== trembling[9]) unstable.push(`${label} (trembling)`);
            const alone = settle(s, all, from, p.x, p.y);
            if (alone !== null && alone !== rested) moved.push(label);
          }
        }
      }
      expect(cases).toBeGreaterThan(50_000);
      expect(firstFew(unstable)).toEqual([]);
      expect(firstFew(moved)).toEqual([]);
    }, 30_000);

    // Moving the placeholder re-flows chips after it so that they land under the pointer: slot a says b, slot b says a.
    it.each<[string, number[], number, number, number]>([
      ['[A]/[B]/[C d], holding C', [146, 252, 146, 54], 2, 126, 214],
      ['[A]/[B c]/[D e], holding D', [187, 259, 56, 145, 140], 3, 292, 48],
    ])('known re-flow case %s: the rule alone cannot settle there, the rest guard can', (_name, widths, held, xLtr, xRtl) => {
      const s = sim(widths, held, rtl);
      const all = scenes(s);
      const p = { x: rtl ? xRtl : xLtr, y: 40 };
      expect(oscillates(s, all, p.x, p.y)).toBe(true);
      for (let from = 0; from < widths.length; from += 1) {
        const rested = feed(s, all, from, Array(30).fill(p));
        expect(feed(s, all, from, Array(60).fill(p)).slot).toBe(rested.slot); // no later identical move changes it
        expect(rested.changes).toBeLessThanOrEqual(widths.length - 1);
      }
    });

    const pressLayouts: [string, number[]][] = [
      ['[A B]/[L]', [100, 100, 340]],
      ['[A]/[b c]/[D]', [300, 100, 100, 300]],
      ['[A B]/[L]/[d e]', [100, 100, 340, 100, 100]],
      ['[A]/[B c]', [200, 200, 50]],
      ['[a B]/[D]', [60, 200, 200]],
      ['a long chip above two short ones: [L]/[a b]', [340, 100, 100]],
      ['[a b]/[L]/[c]', [100, 100, 340, 60]],
      ['a stack of full-row chips: [A]/[B]/[C]/[D]', [340, 340, 340, 340]],
      ['[A]/[B]/[c d]', [340, 340, 100, 100]],
    ];
    it.each(pressLayouts)('pressing a chip and not moving keeps it where it is, at every point of the chip: %s', (_name, widths) => {
      const bad: string[] = [];
      for (let held = 0; held < widths.length; held += 1) {
        const s = sim(widths, held, rtl);
        const all = scenes(s);
        const self = all[held]!.self;
        for (let x = self.left; x <= self.right; x += 2) {
          for (let y = self.top; y <= self.bottom; y += 2) {
            const to = slotAt(s, all[held]!, x, y);
            if (to !== held) bad.push(`hold ${held} at ${x},${y} -> ${to}`);
          }
        }
      }
      expect(firstFew(bad)).toEqual([]);
      expect(bad).toHaveLength(0);
    });

    it('holding the long chip of [A B]/[L] with the pointer above the list settles, on the first slot unless x is past B, and stays there', () => {
      const s = sim([100, 100, 340], 2, rtl);
      const all = scenes(s);
      // A fills 0..100 (centre 50) and B 106..206 (centre 156) in a left-to-right list; mirrored in a right-to-left one.
      const at = (fromStart: number) => (rtl ? 340 - fromStart : fromStart);
      for (const y of [-30, -15, -1]) {
        for (const [x, slot] of [[at(-10), 0], [at(40), 0], [at(100), 0], [at(150), 0], [at(170), 2], [at(330), 2]] as const) {
          const to = settle(s, all, 2, x, y);
          expect(to).toBe(slot);
          expect(slotAt(s, all[to!]!, x, y)).toBe(slot); // and a second, identical move changes nothing
        }
      }
    });

    it('a straight vertical move down, with the list re-flowing after every step, walks through every slot of a stack and back up', () => {
      const s = sim([340, 340, 340], 0, rtl);
      const all = scenes(s);
      const x = 170;
      let to = 0;
      const down: number[] = [];
      for (let y = -10; y <= 150; y += 2) {
        to = slotAt(s, all[to]!, x, y);
        down.push(to);
      }
      expect([...new Set(down)]).toEqual([0, 1, 2]); // in order, never back and forth
      expect(down).toEqual([...down].sort((p, q) => p - q));
      const up: number[] = [];
      for (let y = 150; y >= -10; y -= 2) {
        to = slotAt(s, all[to]!, x, y);
        up.push(to);
      }
      expect([...new Set(up)]).toEqual([2, 1, 0]);
      expect(up).toEqual([...up].sort((p, q) => q - p));
    });

    it('one chip per row, then a short pair: a straight move down passes the first and second slot, and past the pair\'s last chip ends on the last', () => {
      const s = sim([340, 340, 100, 100], 0, rtl);
      const all = scenes(s);
      const walk = (x: number) => {
        let to = 0;
        const seen: number[] = [];
        for (let y = -10; y <= 200; y += 2) {
          to = slotAt(s, all[to]!, x, y);
          if (seen[seen.length - 1] !== to) seen.push(to);
        }
        return seen;
      };
      // At the start of the short pair's row, x still decides there (as in any row of several chips): the slot before the pair.
      expect(walk(rtl ? 320 : 20)).toEqual([0, 1]);
      // Beyond the pair's last chip, in reading direction, the move down ends on the last slot.
      expect(walk(rtl ? -5 : 345)).toEqual([0, 1, 3]);
    });

    it('one row of four chips: a pointer a pixel or two under the row still picks the slot by x, not the end', () => {
      const s = sim([60, 60, 60, 60], 0, rtl); // a b c d; hold a; the others are b c d
      const row = scenes(s)[0]!;
      const centre = (n: number) => (row.others[n]!.left + row.others[n]!.right) / 2;
      const between = (centre(0) + centre(1)) / 2; // between the centres of b and c
      for (const y of [31, 32]) expect(slotAt(s, row, between, y)).toBe(1);
      for (const y of [31, 32]) expect(slotAt(s, row, centre(2) + (rtl ? -5 : 5), y)).toBe(3); // beyond d's centre
    });

    it('two chips on one row: the held chip pressed where it is and the pointer slipping below the row is no move', () => {
      const s = sim([100, 100], 0, rtl);
      const row = scenes(s)[0]!;
      const x = (row.self.left + row.self.right) / 2;
      for (const y of [31, 40, 60]) expect(slotAt(s, row, x, y)).toBe(0);
    });

    it('the held chip on an upper row and a multi-chip last row: just below that row is the x slot, not the end', () => {
      const s = sim([340, 100, 100], 0, rtl); // [L]/[b c]; the last row ends at y = 66
      const row = scenes(s)[0]!;
      const first = row.others[0]!;
      const near = (first.left + first.right) / 2 + (rtl ? 20 : -20); // just ahead of b's centre in reading direction
      expect(slotAt(s, row, near, 68)).toBe(0);
      expect(slotAt(s, row, near, 100)).toBe(0); // still nearest to that row
    });

    it('the held chip below every other row and the pointer below the last of them: the end, wherever x is', () => {
      const s = sim([100, 100, 340], 2, rtl); // [a b]/[L]
      const row = scenes(s)[2]!;
      for (const x of [-20, 10, 120, 330]) {
        expect(slotAt(s, row, x, 32)).toBe(2); // nearer the row above than L itself, but below it
        expect(slotAt(s, row, x, 45)).toBe(2); // on L: it stays
      }
    });

    it('a lone chip the held chip could sit beside is decided by x (before it, after it), and that is stable', () => {
      // [a B]/[D] at 340: D is 200 wide and a is 60, so a fits on D's row.
      const s = sim([60, 200, 200], 0, rtl);
      const all = scenes(s);
      const before = rtl ? 300 : 40; // ahead of D's centre in reading direction
      const after = rtl ? 190 : 150;
      expect(settle(s, all, 0, before, 50)).toBe(1);
      expect(settle(s, all, 0, after, 50)).toBe(2);
      expect(settle(s, all, 2, before, 50)).toBe(1);
      expect(settle(s, all, 1, after, 50)).toBe(2);
    });

    it('a lone chip the held chip could NOT sit beside is decided by its vertical middle, whatever x is', () => {
      // [A B]/[L], holding A: L is 340 wide, so it fills row two on its own and only y can tell before from after.
      const s = sim([100, 100, 340], 0, rtl);
      const all = scenes(s);
      for (const x of [-5, 40, 170, 330]) {
        expect(settle(s, all, 0, x, 40)).toBe(1); // upper half of L (middle 51): before it
        expect(settle(s, all, 0, x, 60)).toBe(2); // lower half: after it
      }
    });
  });

  it('the list width tells whether the held chip fits beside a lone chip; without it the boxes are measured', () => {
    // Held chip 60 wide on row one with B (200); D (200) alone below. In a 340 list a fits beside D: the x rule.
    const a = { left: 0, right: 60, top: 0, bottom: 30 };
    const b = { left: 66, right: 266, top: 0, bottom: 30 };
    const d = { left: 0, right: 200, top: 36, bottom: 66 };
    expect(indexFromPoint([b, d], 150, 40, false, a, 340)).toBe(2); // x rule: right of D's centre, after it
    expect(indexFromPoint([b, d], 150, 40, false, a, 250)).toBe(1); // 200 + 60 > 250: y rule, upper half of D, before it
    expect(indexFromPoint([b, d], 20, 60, false, a, 250)).toBe(2); // lower half: after it
    // 0 or missing: the horizontal extent of the boxes (0..266) stands in; 200 + 60 fits, so the x rule
    expect(indexFromPoint([b, d], 150, 40, false, a, 0)).toBe(2);
    expect(indexFromPoint([b, d], 150, 40, false, a)).toBe(2);
  });
});

// Two chips share a row only when BOTH widths AND the gap between them fit: 140 + 198 = 338 is under a 340px list, but
// 140 + 6 + 198 = 344 is not, so those two are stacked and no x can put one beside the other.
describe('indexFromPoint: the gap between chips counts when judging whether two chips can share a row', () => {
  const a = { left: 0, right: 140, top: 0, bottom: 30 };
  const b = { left: 0, right: 198, top: 36, bottom: 66 };

  it('a pair that fits only without the gap is a stack: the vertical middle decides, whatever x is', () => {
    for (const x of [-20, 10, 50, 98, 100, 150, 330]) {
      expect(indexFromPoint([b], x, 40, false, a, 340, 6)).toBe(0); // upper half of B: before it
      expect(indexFromPoint([b], x, 60, false, a, 340, 6)).toBe(1); // lower half: after it
    }
  });

  it('a pair that fits exactly, gap included, can share a row: x decides; one pixel less room and it cannot', () => {
    const exact = { left: 0, right: 134, top: 0, bottom: 30 }; // 134 + 6 + 200 = 340
    const wide = { left: 0, right: 200, top: 36, bottom: 66 };
    expect(indexFromPoint([wide], 50, 60, false, exact, 340, 6)).toBe(0); // x left of the centre (100): before, though y is low
    expect(indexFromPoint([wide], 150, 40, false, exact, 340, 6)).toBe(1); // x right of the centre: after, though y is high
    const over = { left: 0, right: 135, top: 0, bottom: 30 }; // 135 + 6 + 200 = 341
    expect(indexFromPoint([wide], 50, 60, false, over, 340, 6)).toBe(1);
    expect(indexFromPoint([wide], 150, 40, false, over, 340, 6)).toBe(0);
  });

  it('a gap that is missing or unreadable counts as none (how the function always behaved)', () => {
    expect(indexFromPoint([b], 50, 60, false, a, 340)).toBe(0); // 338 <= 340: the x rule
    expect(indexFromPoint([b], 50, 60, false, a, 340, 0)).toBe(0);
    expect(indexFromPoint([b], 50, 60, false, a, 340, Number.NaN)).toBe(0);
    expect(indexFromPoint([b], 50, 60, false, a, 340, -6)).toBe(0);
  });

  describe.each([false, true])('in a re-flowing list (rtl = %s)', (rtl) => {
    const sim = (widths: number[], held: number, listWidth = 340): Sim => ({ widths, listWidth, rtl, held });
    const at = (fromStart: number, listWidth = 340) => (rtl ? listWidth - fromStart : fromStart); // x measured from the start edge
    /** The slots the placeholder goes through while the pointer moves straight from y0 to y1 at x (the list re-flows after every step). */
    const walk = (s: Sim, x: number, y0: number, y1: number) => {
      const all = scenes(s);
      const seen = [s.held];
      let to = s.held;
      for (let y = y0; y1 >= y0 ? y <= y1 : y >= y1; y += y1 >= y0 ? 2 : -2) {
        to = slotAt(s, all[to]!, x, y);
        if (seen[seen.length - 1] !== to) seen.push(to);
      }
      return seen;
    };

    it('[A]/[B] with 140 + 198: holding A, a straight drag down at any x inside A reaches B\'s slot (it used to stay put at x < 99)', () => {
      for (const x of [10, 50, 98, 100, 139]) expect(walk(sim([140, 198], 0), at(x), 15, 140)).toEqual([0, 1]);
    });

    it('[A]/[B] with 140 + 198: holding B, a straight drag up at any x inside B reaches the first slot', () => {
      for (const x of [10, 100, 120, 197]) expect(walk(sim([140, 198], 1), at(x), 51, -60)).toEqual([1, 0]);
    });

    it('[A]/[B]/[C] with 200, 250, 136: holding the last chip, a straight drag up reaches every slot down to the first', () => {
      for (const x of [10, 60, 120, 135]) expect(walk(sim([200, 250, 136], 2), at(x), 87, -60)).toEqual([2, 1, 0]);
    });

    it('[A]/[B]/[C] with 200, 250, 136: holding the first chip, a straight drag down reaches the last slot', () => {
      for (const x of [10, 100, 190]) expect(walk(sim([200, 250, 136], 0), at(x), 15, 160)).toEqual([0, 1, 2]);
    });

    it('a pair that fits exactly (134 + 6 + 200 = 340) really can share a row, so x still decides there', () => {
      // [200]/[250]/[134]: with the last chip at the front it sits beside the first, so a straight drag up at x = 120 ends
      // on the second slot (the placeholder is on the first chip\'s row); moving left of that chip\'s centre goes on to the first.
      const s = sim([200, 250, 134], 2);
      expect(walk(s, at(120), 87, -60)).toEqual([2, 1]);
      expect(walk(s, at(60), 87, -60)).toEqual([2, 1, 0]);
    });

    /**
     * Stacked layouts of unequal widths in lists of several phone widths: from the held chip, a straight drag down (and up)
     * at a constant x inside it never leaves the placeholder alone on its row, with the pointer past the end of the list,
     * unless it has arrived at the last (first) slot.
     */
    it('survey: a straight drag down or up never leaves the held chip stranded alone on its row, wherever on the chip it was held', () => {
      const rand = seeded(rtl ? 71 : 72);
      let layouts = 0;
      let inTheBand = 0; // layouts with a pair of chips whose widths fit the list only without the gap
      const stranded: string[] = [];
      for (let n = 0; n < 500; n += 1) {
        const listWidth = [320, 340, 375, 430][Math.floor(rand() * 4)]!;
        const count = 2 + Math.floor(rand() * 5);
        const widths = Array.from({ length: count }, () => Math.round(listWidth * (0.42 + rand() * 0.58)));
        // keep only layouts that start out stacked: every neighbouring pair is too wide to share a row
        if (widths.some((w, i) => i > 0 && w + GAP + widths[i - 1]! <= listWidth)) continue;
        layouts += 1;
        if (widths.some((w, i) => widths.some((v, j) => j > i && w + v <= listWidth && w + v + GAP > listWidth))) inTheBand += 1;
        for (let held = 0; held < count; held += 1) {
          const s = sim(widths, held, listWidth);
          const all = scenes(s);
          const self = all[held]!.self;
          const bottom = Math.max(...all.map((sc) => sc.self.bottom)) + 60;
          for (const frac of [0.05, 0.3, 0.55, 0.95]) {
            const x = self.left + (self.right - self.left) * frac;
            const centre = (self.top + self.bottom) / 2;
            for (const [dir, target, y1] of [['down', count - 1, bottom], ['up', 0, -60]] as const) {
              const path: { x: number; y: number }[] = [];
              for (let y = centre; dir === 'down' ? y <= y1 : y >= y1; y += dir === 'down' ? 2 : -2) path.push({ x, y });
              const { slot } = feed(s, all, held, path);
              const now = all[slot]!;
              const alone = !now.others.some((o) => o.top < now.self.bottom && o.bottom > now.self.top);
              if (slot !== target && alone) stranded.push(`${widths.join(',')} in ${listWidth}, hold ${held} at x ${Math.round(x)} ${dir}: ends in slot ${slot}`);
            }
          }
        }
      }
      expect(layouts).toBeGreaterThan(150);
      expect(inTheBand).toBeGreaterThan(10); // the survey does visit the band this fix is about
      expect(firstFew(stranded)).toEqual([]);
    }, 30_000);
  });
});

describe('rows of different heights (a step with its pictures under it is taller)', () => {
  const W = 300;
  const ROW_GAP = 6;
  /** The boxes of a column of full-width rows with these heights (in this order), one under the other. */
  const column = (heights: readonly number[]): Box[] => {
    let y = 0;
    return heights.map((h) => {
      const b = { left: 0, right: W, top: y, bottom: y + h };
      y += h + ROW_GAP;
      return b;
    });
  };
  /** The slot a pointer at y settles on while row `held` is dragged: the rule, the rest guard, and the column re-flowing around the placeholder, until it stops changing. */
  const settleAt = (heights: readonly number[], held: number, from: number, y: number): number => {
    const range = heights.map((_, i) => i);
    let slot = from;
    let rest: Parameters<typeof resolveSlot>[3] = null;
    for (let n = 0; n < 12; n++) {
      const order = moveItem(range, held, slot);
      const boxes = column(order.map((k) => heights[k]!));
      const at = order.indexOf(held);
      const proposed = indexFromPoint(boxes.filter((_, k) => k !== at), 20, y, false, boxes[at], W, ROW_GAP);
      const next = resolveSlot(slot, proposed, { x: 20, y }, rest);
      rest = next.rest;
      if (next.slot === slot) return slot;
      slot = next.slot;
    }
    throw new Error('the slot never came to rest at y=' + y);
  };

  it('a held tall row follows a straight drag through short and tall neighbours, and always comes to rest', () => {
    const heights = [44, 130, 44, 92, 44];
    for (let held = 0; held < heights.length; held++) {
      let slot = held;
      const ys: number[] = [];
      const total = column(heights)[heights.length - 1]!.bottom;
      for (let y = column(heights)[held]!.top + 10; y <= total + 30; y += 3) ys.push(y);
      const seen: number[] = [];
      for (const y of ys) {
        slot = settleAt(heights, held, slot, y);
        seen.push(slot);
      }
      // dragging down never goes back up, and it reaches the last slot below the last row
      expect(seen.every((v, i) => i === 0 || v >= seen[i - 1]!)).toBe(true);
      expect(seen[seen.length - 1]).toBe(heights.length - 1);
    }
  });

  it('a straight drag up reaches the first slot and never comes back down', () => {
    const heights = [44, 130, 44, 92, 44];
    for (let held = 0; held < heights.length; held++) {
      let slot = held;
      const seen: number[] = [];
      for (let y = column(heights)[held]!.bottom - 10; y >= -30; y -= 3) {
        slot = settleAt(heights, held, slot, y);
        seen.push(slot);
      }
      expect(seen.every((v, i) => i === 0 || v <= seen[i - 1]!)).toBe(true);
      expect(seen[seen.length - 1]).toBe(0);
    }
  });

  it('pressing a tall row and not moving is not a move, wherever on it the finger is', () => {
    const heights = [44, 130, 44];
    const box1 = column(heights)[1]!;
    for (let y = box1.top; y <= box1.bottom; y += 5) expect(settleAt(heights, 1, 1, y)).toBe(1);
  });
});

describe('resolveSlot (the rest guard)', () => {
  const at = (x: number, y: number) => ({ x, y });
  it('lets a first change through and remembers where it happened', () => {
    expect(resolveSlot(2, 2, at(10, 10), null)).toEqual({ slot: 2, rest: null });
    expect(resolveSlot(2, 1, at(10, 10), null)).toEqual({ slot: 1, rest: { x: 10, y: 10, tried: [2, 1] } });
  });
  it('a pointer that rests does not go back to a slot it already left there', () => {
    const first = resolveSlot(2, 1, at(10, 10), null);
    const back = resolveSlot(first.slot, 2, at(10, 10), first.rest);
    expect(back.slot).toBe(1);
    expect(resolveSlot(back.slot, 2, at(12, 12), back.rest).slot).toBe(1); // 2.8px away: still resting
  });
  it('a chain through new slots still goes all the way, and then nothing returns', () => {
    let state = resolveSlot(0, 1, at(5, 5), null);
    state = resolveSlot(state.slot, 2, at(5, 5), state.rest);
    expect(state.slot).toBe(2);
    expect(resolveSlot(state.slot, 1, at(5, 5), state.rest).slot).toBe(2);
    expect(resolveSlot(state.slot, 0, at(5, 5), state.rest).slot).toBe(2);
  });
  it('moving REST_RADIUS or more starts afresh: the slot it left can be taken again', () => {
    const first = resolveSlot(2, 1, at(10, 10), null);
    const moved = resolveSlot(first.slot, 2, at(10 + REST_RADIUS, 10), first.rest);
    expect(moved.slot).toBe(2);
    expect(moved.rest).toEqual({ x: 10 + REST_RADIUS, y: 10, tried: [1, 2] });
    const justUnder = resolveSlot(first.slot, 2, at(10 + REST_RADIUS - 0.1, 10), first.rest);
    expect(justUnder.slot).toBe(1);
  });
  it('an unchanged slot never needs a memory, and scrolling the list (a new position inside it) counts as moving', () => {
    expect(resolveSlot(1, 1, at(50, 60), { x: 0, y: 0, tried: [0, 1] })).toEqual({ slot: 1, rest: null });
    const first = resolveSlot(3, 2, at(10, 100), null);
    // the pointer did not move, but the list scrolled 20px: inside the list it is 20px further down
    expect(resolveSlot(first.slot, 3, at(10, 120), first.rest).slot).toBe(3);
  });
});

describe('autoScrollDelta / keyboardTarget', () => {
  it('scrolls only near the edges, faster the closer', () => {
    expect(autoScrollDelta(300, 0, 600)).toBe(0);
    expect(autoScrollDelta(0, 0, 600)).toBeLessThan(0);
    expect(autoScrollDelta(600, 0, 600)).toBeGreaterThan(0);
    expect(Math.abs(autoScrollDelta(5, 0, 600))).toBeGreaterThan(Math.abs(autoScrollDelta(40, 0, 600)));
  });
  it('stops at the ends', () => {
    expect(keyboardTarget(0, -1, 3)).toBeNull();
    expect(keyboardTarget(2, 1, 3)).toBeNull();
    expect(keyboardTarget(1, 1, 3)).toBe(2);
  });
});
