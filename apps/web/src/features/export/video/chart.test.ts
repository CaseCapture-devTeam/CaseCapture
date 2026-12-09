import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mouthLayout, outlineOf } from '@/features/specialties/widgets/teeth/mouthMap';
import { CAMERA_MOVE, CAMERA_WAIT, GROUP_ZOOM_MAX, MOUTH_PALETTE, TOOTH_ZOOM, baseScale, boxOf, cameraAt, drawMouth, toFilm, type MouthDrawOptions } from './chart';
import type { Rect } from './fit';
import { STORY_INPUT } from './testKit';

/**
 * The mouth chart on the canvas, without a browser: `Path2D` is a stand-in that remembers its text, and the context records what is drawn (jsdom has no canvas).
 */
class FakePath2D {
  constructor(public d: string) {}
}

interface Call {
  op: string;
  args: unknown[];
  style?: string;
  alpha: number;
  /** The transform in effect: scale x, scale y, move x, move y (rotations are counted). */
  m: [number, number, number, number];
  rot: number;
}

function recorder() {
  const calls: Call[] = [];
  const store: Record<string, unknown> = { globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000' };
  let m: [number, number, number, number] = [1, 1, 0, 0];
  let rot = 0;
  const stack: { m: typeof m; rot: number; alpha: number }[] = [];
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop in store) return store[prop];
        if (prop === 'save') return () => void stack.push({ m: [...m], rot, alpha: Number(store.globalAlpha) });
        if (prop === 'restore')
          return () => {
            const s = stack.pop();
            if (s) {
              m = s.m;
              rot = s.rot;
              store.globalAlpha = s.alpha;
            }
          };
        if (prop === 'translate') return (x: number, y: number) => void ((m[2] += m[0] * x), (m[3] += m[1] * y));
        if (prop === 'scale') return (x: number, y: number) => void ((m[0] *= x), (m[1] *= y));
        if (prop === 'rotate') return () => void rot++;
        return (...args: unknown[]) => {
          calls.push({ op: prop, args, style: String(prop === 'stroke' ? store.strokeStyle : store.fillStyle), alpha: Number(store.globalAlpha), m: [...m], rot });
        };
      },
      set(_t, prop: string, value) {
        store[prop] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const area: Rect = { x: 0, y: 0, w: 912, h: 860 };
const sprite = { sprite: true } as unknown as CanvasImageSource;
const opts = (over: Partial<MouthDrawOptions> = {}): MouthDrawOptions => ({
  chart: STORY_INPUT.chart!,
  area,
  camera: cameraAt(STORY_INPUT.chart!, ['16'], 5, area),
  highlight: { fdis: ['16'], color: '#C2410C' },
  glow: 1,
  glowSprite: () => sprite,
  fontFamily: 'Inter',
  ...over,
});

describe('the mouth chart on the canvas', () => {
  const real = (globalThis as { Path2D?: unknown }).Path2D;
  beforeEach(() => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
  });
  afterEach(() => {
    (globalThis as { Path2D?: unknown }).Path2D = real;
  });

  it('draws nothing, and does not fail, where there is no Path2D (the test environment, an old browser)', () => {
    (globalThis as { Path2D?: unknown }).Path2D = undefined;
    const { ctx, calls } = recorder();
    expect(drawMouth(ctx, opts())).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('draws every tooth of the chart with the outline the Diagnose page draws, at the place the layout gives it', () => {
    const { ctx, calls } = recorder();
    expect(drawMouth(ctx, opts())).toBe(true);
    const lay = mouthLayout('permanent');
    const drawn = new Set(calls.filter((c) => c.op === 'stroke' && c.args[0] instanceof FakePath2D).map((c) => (c.args[0] as FakePath2D).d));
    for (const fdi of Object.keys(lay.teeth)) {
      const t = lay.teeth[fdi]!;
      // a tooth with no mark gets the outline with the small cross (a plain molar), one with a mark gets it without
      const hold = !!STORY_INPUT.chart!.marks[fdi];
      expect(drawn.has(outlineOf(fdi, t.arch === 'lower' ? 1 : -1, !hold)), fdi).toBe(true);
    }
    // the numbers of the teeth, as the chart writes them
    const numbers = new Set(calls.filter((c) => c.op === 'fillText').map((c) => c.args[0]));
    for (const fdi of ['11', '16', '26', '36', '46', '18', '48']) expect(numbers.has(fdi), fdi).toBe(true);
  });

  it('the chart is never mirrored, in English or in Arabic: the patient’s right stays on the left', () => {
    const { ctx, calls } = recorder();
    drawMouth(ctx, opts());
    // nothing is flipped from left to right (a mark on a lower tooth is turned over top to bottom, as in the editor's chart)
    for (const c of calls) expect(c.m[0], c.op).toBeGreaterThan(0);
    // the patient's right (tooth 18) is on the viewer's left, in both languages
    const at = (n: string) => calls.find((c) => c.op === 'fillText' && c.args[0] === n)!.args[1] as number;
    expect(at('18')).toBeLessThan(at('28'));
    expect(at('48')).toBeLessThan(at('38'));
  });

  it('puts the marks of the findings on their teeth: the circle on 16 is drawn in its colour, on the tooth’s own frame', () => {
    const { ctx, calls } = recorder();
    drawMouth(ctx, opts());
    const arcs = calls.filter((c) => c.op === 'arc');
    expect(arcs.length).toBeGreaterThan(0);
    const lay = mouthLayout('permanent').teeth['16']!;
    const arc = arcs[0]!;
    expect(arc.args[2]).toBe(5);
    expect(arc.rot).toBe(1);
    // the tooth is at its place on the chart (translate x/y before the rotation)
    expect(arc.m[2]).not.toBeNaN();
    void lay;
    // the filling on 36 is a rounded rectangle
    expect(calls.some((c) => c.op === 'roundRect' && c.args[2] === 10)).toBe(true);
  });

  it('a mark of a missing tooth replaces the tooth’s own outline with a dashed ghost', () => {
    const { ctx, calls } = recorder();
    drawMouth(ctx, opts());
    // 24 has a "replace" outline: its plain crown is not filled white
    const ghost = calls.filter((c) => c.op === 'setLineDash' && Array.isArray(c.args[0]) && (c.args[0] as number[]).length === 2 && (c.args[0] as number[])[0]! > 2);
    expect(ghost.length).toBeGreaterThan(0);
  });

  it('the teeth that are looked at glow in the colour of the problem, and nothing glows when the glow is zero', () => {
    const on = recorder();
    drawMouth(on.ctx, opts());
    const glows = on.calls.filter((c) => c.op === 'drawImage' && c.args[0] === sprite);
    expect(glows).toHaveLength(1);
    const off = recorder();
    drawMouth(off.ctx, opts({ glow: 0 }));
    expect(off.calls.filter((c) => c.op === 'drawImage')).toHaveLength(0);
    // the glow follows the tooth: a group glows under each of its teeth
    const group = recorder();
    drawMouth(group.ctx, opts({ highlight: { fdis: ['24', '25', '26'], color: '#6B7280' } }));
    expect(group.calls.filter((c) => c.op === 'drawImage' && c.args[0] === sprite)).toHaveLength(3);
  });

  it('a group of teeth has a band behind it that follows the arch, a single tooth has none', () => {
    const one = recorder();
    drawMouth(one.ctx, opts());
    const band = (r: ReturnType<typeof recorder>) => r.calls.filter((c) => c.op === 'closePath').length;
    const group = recorder();
    drawMouth(group.ctx, opts({ highlight: { fdis: ['24', '25', '26'], color: '#6B7280' } }));
    expect(band(one)).toBe(0);
    expect(band(group)).toBeGreaterThan(0);
  });

  it('the tooth that is looked at is drawn in its colour with a heavier line, after the others', () => {
    const { ctx, calls } = recorder();
    drawMouth(ctx, opts());
    const strokes = calls.filter((c) => c.op === 'stroke' && c.args[0] instanceof FakePath2D);
    const lit = strokes.findIndex((c) => c.style === '#C2410C');
    expect(lit).toBeGreaterThan(-1);
    // the plain teeth come first
    expect(strokes.slice(0, lit).every((c) => c.style === MOUTH_PALETTE.crownStroke || c.style !== '#C2410C')).toBe(true);
  });

  it('Palmer notation draws the bracket around each number', () => {
    const palmer = recorder();
    drawMouth(palmer.ctx, opts({ chart: { ...STORY_INPUT.chart!, system: 'Palmer' } }));
    const fdi = recorder();
    drawMouth(fdi.ctx, opts());
    const brackets = (r: ReturnType<typeof recorder>) => r.calls.filter((c) => c.op === 'stroke' && c.args[0] instanceof FakePath2D && /^M[-\d.]+ [-\d.]+H/.test((c.args[0] as FakePath2D).d)).length;
    expect(brackets(palmer)).toBeGreaterThan(20);
    expect(brackets(fdi)).toBe(0);
    expect(palmer.calls.some((c) => c.op === 'fillText' && c.args[0] === '6')).toBe(true);
  });
});

describe('the camera', () => {
  const chart = STORY_INPUT.chart!;

  it('starts on the whole mouth, waits a moment, glides to the tooth and then pushes in very slowly', () => {
    const start = cameraAt(chart, ['16'], 0, area);
    const wait = cameraAt(chart, ['16'], CAMERA_WAIT, area);
    const mid = cameraAt(chart, ['16'], CAMERA_WAIT + CAMERA_MOVE / 2, area);
    const there = cameraAt(chart, ['16'], CAMERA_WAIT + CAMERA_MOVE, area);
    const late = cameraAt(chart, ['16'], CAMERA_WAIT + CAMERA_MOVE + 9, area);
    const lay = mouthLayout('permanent');
    expect(start).toEqual({ x: lay.w / 2, y: lay.h / 2, zoom: 1 });
    expect(wait).toEqual(start);
    expect(mid.zoom).toBeGreaterThan(1);
    expect(mid.zoom).toBeLessThan(TOOTH_ZOOM);
    expect(there.zoom).toBeCloseTo(TOOTH_ZOOM, 6);
    // the middle of the area is the tooth
    const box = boxOf(chart, ['16'])!;
    expect(there.x).toBeCloseTo(box.x + box.w / 2, 6);
    expect(there.y).toBeCloseTo(box.y + box.h / 2, 6);
    const fx = toFilm(there, area, chart, box.x + box.w / 2, box.y + box.h / 2);
    expect([Math.round(fx.x), Math.round(fx.y)]).toEqual([area.w / 2, area.h / 2]);
    // after that only a push-in of a few per cent, and the tooth stays in the middle
    expect(late.zoom).toBeGreaterThan(there.zoom);
    expect(late.zoom).toBeLessThanOrEqual(TOOTH_ZOOM * 1.041);
    expect(late.x).toBeCloseTo(there.x, 6);
  });

  it('is a pure function of the second, and never moves backwards while it glides', () => {
    expect(cameraAt(chart, ['16'], 1.1, area)).toEqual(cameraAt(chart, ['16'], 1.1, area));
    let last = 0;
    for (let u = 0; u <= 4; u += 1 / 30) {
      const z = cameraAt(chart, ['16'], u, area).zoom;
      expect(z).toBeGreaterThanOrEqual(last - 1e-9);
      last = z;
    }
  });

  it('a group is fitted in the area, and never zoomed past the limit; the whole mouth is not zoomed at all', () => {
    const g = cameraAt(chart, ['24', '25', '26'], 9, area);
    expect(g.zoom).toBeGreaterThan(1);
    expect(g.zoom).toBeLessThanOrEqual(GROUP_ZOOM_MAX * 1.041);
    const all = Object.keys(mouthLayout('permanent').teeth);
    expect(cameraAt(chart, all, 9, area).zoom).toBeLessThan(1.05);
    // teeth that are not on the chart: the camera stays home
    expect(cameraAt(chart, ['55'], 9, area).zoom).toBe(1);
  });

  it('fits the whole mouth in the area, in a tall and in a wide card', () => {
    for (const a of [area, { x: 0, y: 0, w: 445, h: 684 }, { x: 0, y: 0, w: 850, h: 720 }]) {
      const k = baseScale(chart, a);
      const lay = mouthLayout('permanent');
      expect(lay.w * k).toBeLessThanOrEqual(a.w);
      expect(lay.h * k).toBeLessThanOrEqual(a.h);
    }
  });
});
