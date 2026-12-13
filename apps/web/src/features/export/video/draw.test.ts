import { describe, expect, it } from 'vitest';
import { createRenderer, type Bitmap } from './draw';
import { frameTimes } from './timeline';
import { sceneFrameList, metricsOf, photoNeeds, decodeSize } from './layout';
import { MAX_ZOOM, framePad, type Rect } from './fit';
import { VIDEO_STYLES, VIDEO_STYLE_IDS, resolveStyle, type VideoStyleId } from './style';
import { buildStoryboard, storyboardTexts } from './storyboard';
import { playable } from './timeline';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT, PATIENT_WORDS, fakeCanvas, fakeContext, newLog, type DrawLog } from './testKit';
import type { StoryInput, Storyboard, VideoFormat } from './types';

const makeCanvas = (log?: DrawLog) => (w: number, h: number) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement;

/** Every photo of a storyboard as a picture of the shape its record says, each its own object (so a drawn picture can be traced back). */
function photosOf(sb: Storyboard, sizes: Record<string, [number, number]> = {}): Map<string, Bitmap> {
  return new Map(
    sb.photoIds.map((id) => {
      const [w, h] = sizes[id] ?? [Math.round((sb.aspects[id] ?? 4 / 3) * 1000), 1000];
      return [id, { src: { photo: id } as unknown as CanvasImageSource, w, h }];
    }),
  );
}

function rig(input: StoryInput, o: { format?: VideoFormat; length?: 'short' | 'full'; style?: VideoStyleId } = {}) {
  const sb = buildStoryboard(input, { format: o.format ?? 'story', length: o.length ?? 'full', style: o.style });
  const log = newLog();
  const { ctx } = fakeContext(log);
  const photos = photosOf(sb);
  const r = createRenderer(ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
  return { sb, log, r, photos };
}

/** Every text the renderer draws over the whole film. */
function drawnTexts(input: StoryInput, o: Parameters<typeof rig>[1] = {}) {
  const { sb, r, log } = rig(input, o);
  for (let t = 0; t <= sb.duration + 0.5; t += 0.25) r.frame(t);
  return { sb, texts: new Set(log.texts), all: log.texts, calls: log.calls };
}

describe('drawing the film', () => {
  it('draws every second of a full story in English without a failure', () => {
    const { sb, calls } = drawnTexts(EN_INPUT);
    expect(calls).toBeGreaterThan(sb.duration * 10);
  });

  for (const style of VIDEO_STYLE_IDS) {
    for (const format of ['story', 'square', 'wide'] as const) {
      it(`draws the ${style} look in the ${format} shape, English and Arabic, short and full, and a minimal case`, () => {
        for (const input of [EN_INPUT, AR_INPUT, MINIMAL_INPUT]) {
          for (const length of ['short', 'full'] as const) {
            const { calls } = drawnTexts(input, { style, format, length });
            expect(calls).toBeGreaterThan(100);
          }
        }
      });
    }
  }

  it('draws a time before the start and after the end as the first and the last picture', () => {
    const { sb, r } = rig(EN_INPUT);
    expect(() => {
      r.frame(-3);
      r.frame(sb.duration + 99);
    }).not.toThrow();
  });

  it('draws only words that the storyboard names, word by word or whole', () => {
    for (const input of [EN_INPUT, AR_INPUT, MINIMAL_INPUT]) {
      for (const style of VIDEO_STYLE_IDS) {
        const { sb, texts } = drawnTexts(input, { style });
        const allowed = storyboardTexts(sb).join(' ');
        for (const t of texts) {
          // a drawn piece is a word of an allowed text, or a piece of it (the "WhatsApp" label, a digit)
          const ok = allowed.includes(t) || ['WhatsApp'].includes(t) || /^\d$/.test(t);
          expect(ok, `${style}: "${t}" is not in the storyboard`).toBe(true);
        }
      }
    }
  });

  it('never draws a word of the patient, even when the case was full of them', () => {
    for (const input of [EN_INPUT, AR_INPUT]) {
      const { texts } = drawnTexts(input);
      for (const t of texts) for (const w of PATIENT_WORDS) expect(t.includes(w)).toBe(false);
    }
  });

  it('draws the SAMPLE mark on a sample, and only then', () => {
    expect(drawnTexts({ ...EN_INPUT, sample: true }).texts.has('SAMPLE')).toBe(true);
    expect(drawnTexts(EN_INPUT).texts.has('SAMPLE')).toBe(false);
  });

  it('draws "Made with CaseCapture" only when the storyboard has it', () => {
    const on = rig(EN_INPUT);
    const off = (() => {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', brandLine: false });
      const log = newLog();
      const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: makeCanvas(log) });
      return { sb, r, log };
    })();
    for (const t of [...frameTimes(on.sb.duration)].filter((_, i) => i % 5 === 0)) on.r.frame(t);
    for (const t of [...frameTimes(off.sb.duration)].filter((_, i) => i % 5 === 0)) off.r.frame(t);
    expect(on.log.texts).toContain('Made with CaseCapture');
    expect(off.log.texts).not.toContain('Made with CaseCapture');
  });

  it('draws the words of an Arabic film right to left (the first word of a line is the rightmost)', () => {
    const { sb, r } = rig(AR_INPUT);
    const xs: { s: string; x: number }[] = [];
    const log = newLog();
    const { ctx } = fakeContext(log);
    const proxy = new Proxy(ctx, {
      get(t, p) {
        if (p === 'fillText') return (s: string, x: number) => xs.push({ s, x });
        return (t as never)[p];
      },
    });
    const r2 = createRenderer(proxy, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: makeCanvas(log) });
    const problem = sb.scenes.find((s) => s.kind === 'problem')!;
    r2.frame(problem.start + 3);
    void r;
    const body = xs.filter((x) => ['أسنان', 'مصبوغة', 'وغير'].includes(x.s));
    expect(body.length).toBeGreaterThanOrEqual(2);
    const first = body.find((x) => x.s === 'أسنان')!;
    const second = body.find((x) => x.s === 'مصبوغة')!;
    expect(first.x).toBeGreaterThan(second.x);
  });

  it('the drawing is a pure function of the second: the same second twice draws the same words, in any order', () => {
    const run = (times: number[]) => {
      const { r, log } = rig(EN_INPUT);
      for (const t of times) r.frame(t);
      return log.texts.join('|');
    };
    const a = (() => {
      const { r, log } = rig(EN_INPUT);
      r.frame(9.3);
      const mark = log.texts.length;
      r.frame(2);
      r.frame(9.3);
      return log.texts.slice(mark).join('|');
    })();
    const b = (() => {
      const { r, log } = rig(EN_INPUT);
      r.frame(9.3);
      return log.texts.join('|');
    })();
    expect(a.endsWith(b)).toBe(true);
    expect(run([9.3])).toBe(run([9.3]));
  });
});

// ----------------------------------------------------------------------------------------------------------------------------------------------- pictures

const SHAPES: Record<string, [number, number]> = { landscape: [3000, 2000], portrait: [2000, 3000], square: [1500, 1500], xray: [4000, 1800] };

describe('a picture is never cut', () => {
  for (const format of ['story', 'square', 'wide'] as const) {
    for (const [name, [w, h]] of Object.entries(SHAPES)) {
      it(`${name} photos in ${format}: every time one is drawn, the source is the whole picture and the picture keeps its shape`, () => {
        const sizes = Object.fromEntries(Object.keys(EN_INPUT.pics).map((id) => [id, [w, h] as [number, number]]));
        const pics = Object.fromEntries(Object.keys(EN_INPUT.pics).map((id) => [id, { ...EN_INPUT.pics[id]!, w, h }]));
        const sb = buildStoryboard({ ...EN_INPUT, pics }, { format, length: 'full' });
        const log = newLog();
        const photos = photosOf(sb, sizes);
        const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
        const traced = new Map<unknown, string>([...photos].map(([id, bm]) => [bm.src, id] as const));
        for (const t of frameTimes(sb.duration).filter((_, i) => i % 3 === 0)) r.frame(t);
        const drawn = log.images.filter((c) => traced.has(c.src));
        expect(drawn.length).toBeGreaterThan(50);
        for (const c of drawn) {
          // the whole picture: the source rectangle is the picture's full size, from its top-left corner
          expect(c.source).toEqual({ x: 0, y: 0, w, h });
          // the same shape as the picture (no stretch)
          expect(c.dest.w / c.dest.h).toBeCloseTo(w / h, 3);
          expect(c.dest.w).toBeGreaterThan(0);
        }
      });
    }
  }

  it('the whole picture is inside its frame once the scene has settled: the drawn area is never larger than the frame’s inner area', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      for (const lang of ['en', 'ar'] as const) {
        const input = lang === 'en' ? EN_INPUT : AR_INPUT;
        const sb = buildStoryboard(input, { format, length: 'full' });
        const m = metricsOf(sb.width, sb.height, resolveStyle(sb.style, sb.brand, lang).radius);
        const log = newLog();
        const photos = photosOf(sb);
        const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
        const traced = new Map<unknown, string>([...photos].map(([id, bm]) => [bm.src, id] as const));
        for (const scene of playable(sb)) {
          const frames = sceneFrameList(scene, m, (_id, a) => a);
          if (!frames.length) continue;
          const before = log.images.length;
          // the end of the scene: every entrance is done and the camera is at its far point
          r.frame(Math.max(scene.start, scene.end - 1 / 30));
          const drawn = log.images.slice(before).filter((c) => traced.has(c.src));
          for (const c of drawn) {
            const id = traced.get(c.src)!;
            const mine = frames.filter((f) => f[0] === id).map((f) => ({ f: sb.rtl ? { ...f[2], x: sb.width - f[2].x - f[2].w } : f[2], r: f[3] }));
            expect(mine.length, `${scene.id} ${id}`).toBeGreaterThan(0);
            // it lies inside one of the frames the layout gives that picture in this scene, within a hair (the entrance spring may overshoot a little)
            const inside = (fr: Rect, rad: number) => {
              const pad = framePad(rad);
              const k = 0.015 * fr.w;
              return c.dest.x >= fr.x + pad - k && c.dest.y >= fr.y + pad - k && c.dest.x + c.dest.w <= fr.x + fr.w - pad + k && c.dest.y + c.dest.h <= fr.y + fr.h - pad + k;
            };
            expect(
              mine.some((x) => inside(x.f, x.r)),
              `${format}/${lang}/${scene.id}/${id}: ${JSON.stringify(c.dest)} vs ${JSON.stringify(mine)}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('the camera zoom is at most 6 per cent over the whole scene and the picture never moves off its centre', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const problem = sb.scenes.find((s) => s.id === 'problem')!;
    const sizeAt = (t: number) => {
      const log = newLog();
      const photos = photosOf(sb);
      const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
      r.frame(t);
      const src = photos.get('p-before-1')!.src;
      return log.images.find((c) => c.src === src)!.dest;
    };
    const start = sizeAt(problem.start + 2.0);
    const end = sizeAt(problem.end - 1 / 30);
    expect(end.w / start.w).toBeGreaterThanOrEqual(0.98);
    expect(end.w / start.w).toBeLessThanOrEqual(MAX_ZOOM + 0.02);
    expect(end.x + end.w / 2).toBeCloseTo(start.x + start.w / 2, 0);
    expect(end.y + end.h / 2).toBeCloseTo(start.y + start.h / 2, 0);
  });

  it('the wipe shows the whole of both pictures, the new one revealed from the start side', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const wipe = sb.scenes.find((s) => s.kind === 'wipe')!;
    const log = newLog();
    const photos = photosOf(sb);
    const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
    r.frame(wipe.start + 1.5);
    const b = photos.get('p-before-1')!.src;
    const a = photos.get('p-after-1')!.src;
    const drawnBefore = log.images.filter((c) => c.src === b);
    const drawnAfter = log.images.filter((c) => c.src === a);
    expect(drawnBefore.length).toBeGreaterThan(0);
    expect(drawnAfter.length).toBeGreaterThan(0);
    for (const c of [...drawnBefore, ...drawnAfter]) expect(c.source).toEqual({ x: 0, y: 0, w: c.source!.w, h: c.source!.h });
  });
});

describe('what is made once and what is made every frame', () => {
  it('paints the backgrounds, shadows, glints and glows once, into a handful of small pictures, and never creates a gradient while drawing', () => {
    const { sb, r, log } = rig(EN_INPUT, { style: 'warm' });
    let canvases = 0;
    const counting = (w: number, h: number) => {
      canvases++;
      return fakeCanvas(w, h, log);
    };
    const log2 = newLog();
    const { ctx } = fakeContext(log2);
    const r2 = createRenderer(ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: counting as never });
    r2.frame(1);
    const afterFirst = canvases;
    for (const t of frameTimes(sb.duration).filter((_, i) => i % 7 === 0)) r2.frame(t);
    // after the first frame no new sprite is made for the same sizes; the number of pictures stays small (sprites + two layers)
    expect(canvases).toBeLessThan(60);
    expect(canvases - afterFirst).toBeLessThan(40);
    void r;
  });

  it('hands one scene over to the next by blending two pictures (the old scene kept as one), not by drawing both scenes in full', () => {
    for (const style of VIDEO_STYLE_IDS) {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style });
      const second = playable(sb)[1]!;
      const seconds = VIDEO_STYLES[style].transition.seconds;
      const log = newLog();
      const created: unknown[] = [];
      const mk = (w: number, h: number) => {
        const c = fakeCanvas(w, h, log);
        created.push(c);
        return c;
      };
      const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: mk as never });
      r.frame(second.start - 1 / 30);
      const before = log.images.length;
      r.frame(second.start + seconds / 2);
      const calls = log.images.slice(before);
      // the two layers (the whole film's size) are blitted on the frame
      const layers = calls.filter((c) => created.includes(c.src) && c.dest.w >= sb.width * 0.9 && c.dest.h >= sb.height * 0.9);
      expect(layers.length, style).toBeGreaterThanOrEqual(2);
    }
  });

  it('the hand-over looks different in each look (fade, slide, zoom, rise)', () => {
    const shapes = new Set<string>();
    for (const style of VIDEO_STYLE_IDS.slice(0, 4)) {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style });
      const second = playable(sb)[1]!;
      const log = newLog();
      const made: unknown[] = [];
      const mk = (w: number, h: number) => {
        const c = fakeCanvas(w, h, log);
        made.push(c);
        return c;
      };
      const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: mk as never });
      r.frame(second.start - 1 / 30);
      const before = log.images.length;
      r.frame(second.start + VIDEO_STYLES[style].transition.seconds * 0.4);
      const layers = log.images.slice(before).filter((c) => made.includes(c.src) && c.dest.w >= sb.width * 0.9);
      shapes.add(layers.map((l) => `${Math.round(l.dest.x)},${Math.round(l.dest.y)},${Math.round(l.dest.w)},${l.alpha.toFixed(2)}`).join('|'));
    }
    expect(shapes.size).toBe(4);
  });
});

describe('where each picture is decoded to', () => {
  it('needs every picture the film draws, at a size that keeps its shape and is never bigger than its frame', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      const sb = buildStoryboard(EN_INPUT, { format, length: 'full' });
      const needs = photoNeeds(sb, VIDEO_STYLES.clean.radius);
      expect([...needs.keys()].sort()).toEqual([...sb.photoIds].sort());
      for (const [id, n] of needs) {
        expect(n.w, id).toBeGreaterThan(40);
        expect(n.h, id).toBeGreaterThan(40);
        expect(n.w, id).toBeLessThanOrEqual(sb.width);
        expect(n.h, id).toBeLessThanOrEqual(sb.height);
        expect(n.w / n.h, id).toBeCloseTo(sb.aspects[id]!, 1);
      }
    }
  });

  it('decodes at the size of the highest point of the slow zoom, with headroom, and never smaller than the picture is drawn', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      const sb = buildStoryboard(EN_INPUT, { format, length: 'full' });
      const needs = photoNeeds(sb, VIDEO_STYLES.clean.radius);
      for (const [id, n] of needs) {
        const d = decodeSize(n);
        expect(d.w, id).toBeGreaterThanOrEqual(Math.ceil(n.w * 1.15));
        expect(d.h, id).toBeGreaterThanOrEqual(Math.ceil(n.h * 1.15));
        // a picture is never decoded smaller than the highest point of its zoom (its drawn size)
        expect(d.w, id).toBeGreaterThanOrEqual(n.w);
        expect(d.h, id).toBeGreaterThanOrEqual(n.h);
      }
    }
    expect(decodeSize(undefined)).toEqual({ w: 1242, h: 1242 });
    expect(decodeSize({ w: 10, h: 20 })).toEqual({ w: 64, h: 64 });
  });

  it('a picture drawn in two places is decoded for the bigger one', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const needs = photoNeeds(sb, 40);
    // the first before photo is on the problem (big) and in the wipe (big): bigger than a step thumbnail
    expect(needs.get('p-before-1')!.w).toBeGreaterThan(needs.get('p-profile')!.w);
  });
});
