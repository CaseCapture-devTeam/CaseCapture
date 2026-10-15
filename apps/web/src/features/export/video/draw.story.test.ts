import { afterEach, describe, expect, it } from 'vitest';
import { createRenderer, type Bitmap } from './draw';
import { framePad, type Rect } from './fit';
import { metricsOf, photoNeeds, sceneFrameList, toothRegions } from './layout';
import { VIDEO_STYLES, VIDEO_STYLE_IDS, resolveStyle, type VideoStyleId } from './style';
import { buildStoryboard, scenePhotos, storyboardTexts } from './storyboard';
import { PATIENT_WORDS, STORY_INPUT, STORY_INPUT_AR, fakeCanvas, fakeContext, newLog, type DrawLog } from './testKit';
import { frameTimes, playable } from './timeline';
import type { Storyboard, VideoFormat } from './types';
import { CAMERA_MOVE, CAMERA_WAIT } from './chart';

/**
 * The two scenes of the "whole story": the tooth (the chart zooms in, a label, the words) and the pages of its pictures. `Path2D` is a stand-in that remembers its text, as the
 * test environment has none (without it the chart is skipped and everything else is still drawn).
 */
class FakePath2D {
  constructor(public d?: string) {}
}

const makeCanvas = (log?: DrawLog) => (w: number, h: number) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement;

function photosOf(sb: Storyboard): Map<string, Bitmap> {
  return new Map(sb.photoIds.map((id) => [id, { src: { photo: id } as unknown as CanvasImageSource, w: Math.round((sb.aspects[id] ?? 4 / 3) * 1000), h: 1000 }]));
}

function rig(o: { input?: typeof STORY_INPUT; format?: VideoFormat; style?: VideoStyleId } = {}) {
  const sb = buildStoryboard(o.input ?? STORY_INPUT, { format: o.format ?? 'story', length: 'story', style: o.style });
  const log = newLog();
  const photos = photosOf(sb);
  const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
  return { sb, log, r, photos };
}

const sweep = (sb: Storyboard, r: { frame(t: number): void }, step = 0.25) => {
  for (let t = 0; t <= sb.duration + 0.5; t += step) r.frame(t);
};

describe('drawing the whole story', () => {
  const real = (globalThis as { Path2D?: unknown }).Path2D;
  afterEach(() => {
    (globalThis as { Path2D?: unknown }).Path2D = real;
  });

  for (const withPath of [false, true]) {
    for (const style of VIDEO_STYLE_IDS) {
      it(`draws the ${style} look in every shape, English and Arabic, ${withPath ? 'with' : 'without'} Path2D`, () => {
        (globalThis as { Path2D?: unknown }).Path2D = withPath ? FakePath2D : undefined;
        for (const format of ['story', 'square', 'wide'] as const) {
          for (const input of [STORY_INPUT, STORY_INPUT_AR]) {
            const { sb, r, log } = rig({ input, style, format });
            expect(sb.scenes.some((s) => s.kind === 'tooth')).toBe(true);
            sweep(sb, r, 0.4);
            expect(log.calls, `${style}/${format}`).toBeGreaterThan(200);
          }
        }
      });
    }
  }

  it('draws only words that the storyboard names (and the numbers of the teeth on the chart)', () => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
    for (const input of [STORY_INPUT, STORY_INPUT_AR]) {
      for (const style of ['clean', 'elegant', 'words', 'journey'] as const) {
        const { sb, r, log } = rig({ input, style });
        sweep(sb, r);
        const allowed = storyboardTexts(sb).join(' ');
        for (const t of new Set(log.texts)) {
          // the label of a tooth and the caption of a picture are two of the storyboard's texts drawn in one pill
          const pieces = t.split('  ·  ').map((x) => x.replace(/…$/, ''));
          const ok = pieces.every((x) => allowed.includes(x)) || t === 'WhatsApp' || /^\d{1,2}$/.test(t);
          expect(ok, `${style}: "${t}" is not in the storyboard`).toBe(true);
        }
        for (const t of log.texts) for (const w of PATIENT_WORDS) expect(t.includes(w)).toBe(false);
      }
    }
  });

  it('the tooth scene writes the label on the chart after the camera is there, then the problem, what is done and why', () => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
    const { sb, r, log } = rig();
    const tooth = sb.scenes.find((s) => s.id === 'tooth-1')!;
    r.frame(tooth.start + 0.2);
    expect(log.texts).not.toContain('Tooth 16  ·  Caries, deep');
    // the numbers of the chart are there from the first moment
    expect(log.texts).toContain('16');
    r.frame(tooth.start + CAMERA_WAIT + CAMERA_MOVE + 1);
    expect(log.texts).toContain('Tooth 16  ·  Caries, deep');
    r.frame(tooth.end - 1 / 30);
    for (const w of ['Decay', 'Root', 'canal,', 'Why:', 'hurts', 'cracked']) expect(log.texts, w).toContain(w);
  });

  it('without Path2D the scene still tells the words (the chart is only skipped)', () => {
    (globalThis as { Path2D?: unknown }).Path2D = undefined;
    const { sb, r, log } = rig();
    const tooth = sb.scenes.find((s) => s.id === 'tooth-1')!;
    r.frame(tooth.end - 1 / 30);
    expect(log.texts).toContain('Why:');
    expect(log.texts).not.toContain('48');
  });

  it('a watched tooth has no treatment line, and a tooth with no reason has no "Why"', () => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
    const { sb, r, log } = rig();
    const watched = sb.scenes.find((s) => s.id === 'tooth-3')!;
    r.frame(watched.end - 1 / 30);
    expect(log.texts).toContain('Tooth 36  ·  Filling');
    expect(log.texts).toContain('old');
    expect(log.texts).not.toContain('Why:');
    expect(log.texts).not.toContain('Root');
  });

  it('the pages of pictures draw every picture whole, with its badge, its day and its step', () => {
    const { sb, r, log, photos } = rig();
    const page = sb.scenes.find((s) => s.id === 'tooth-1-p1')!;
    r.frame(page.end - 1 / 30);
    expect(log.texts).toEqual(expect.arrayContaining(['Before', 'During']));
    // the first picture is the diagnosis one: its caption is the finding and the day it was taken
    expect(log.texts.some((t) => t === '29 Aug  ·  Caries, deep')).toBe(true);
    const traced = new Map<unknown, string>([...photos].map(([id, bm]) => [bm.src, id] as const));
    const drawn = log.images.filter((c) => traced.has(c.src));
    expect(new Set(drawn.map((c) => traced.get(c.src)))).toEqual(new Set(['t16-found', 't16-before', 't16-during-1', 't16-during-2']));
    for (const c of drawn) {
      const bm = photos.get(traced.get(c.src)!)!;
      expect(c.source).toEqual({ x: 0, y: 0, w: bm.w, h: bm.h });
      expect(c.dest.w / c.dest.h).toBeCloseTo(bm.w / bm.h, 3);
    }
  });

  it('the "After" badge is on the pictures after the treatment', () => {
    const { sb, r, log } = rig();
    r.frame(sb.scenes.find((s) => s.id === 'tooth-1-p2')!.end - 1 / 30);
    expect(log.texts).toContain('After');
    expect(log.texts).toContain('20 Sep  ·  Zirconia crown');
  });

  it('a long caption is cut with an ellipsis to fit the picture instead of running out of it', () => {
    const long = { ...STORY_INPUT, teeth: STORY_INPUT.teeth.map((t) => ({ ...t, photos: t.photos.map((p) => ({ ...p, caption: 'A very long name of a step that goes on and on and on about the root canal' })) })) };
    const { sb, r, log } = rig({ input: long, format: 'square' });
    r.frame(sb.scenes.find((s) => s.id === 'tooth-1-p1')!.end - 1 / 30);
    const captions = log.texts.filter((t) => t.includes('A very long'));
    expect(captions.length).toBeGreaterThan(0);
    expect(captions.some((t) => t.endsWith('…'))).toBe(true);
  });

  it('the drawing is a pure function of the second: the same second twice draws the same words', () => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
    const at = (times: number[]) => {
      const { r, log } = rig();
      for (const t of times) r.frame(t);
      return log.texts.join('|');
    };
    const { sb } = rig();
    const t = sb.scenes.find((s) => s.id === 'tooth-1')!.start + 3.2;
    const a = at([t]);
    expect(at([t])).toBe(a);
    expect(at([0.5, t]).endsWith(a)).toBe(true);
  });
});

describe('where the pictures of the whole story are', () => {
  it('registers every picture of a page in the frames of its scene, and the film decodes exactly the pictures it shows', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      const sb = buildStoryboard(STORY_INPUT, { format, length: 'story' });
      const m = metricsOf(sb.width, sb.height, VIDEO_STYLES.clean.radius);
      for (const s of playable(sb).filter((x) => x.kind === 'toothPhotos')) {
        const frames = sceneFrameList(s, m, (_id, a) => a);
        expect(frames.map((f) => f[0]), `${format}/${s.id}`).toEqual(scenePhotos(s).map((p) => p.photoId));
      }
      // the tooth scene has no picture of the case in it
      expect(sceneFrameList(playable(sb).find((x) => x.kind === 'tooth')!, m, (_id, a) => a)).toEqual([]);
      const needs = photoNeeds(sb, VIDEO_STYLES.clean.radius);
      expect([...needs.keys()].sort()).toEqual([...sb.photoIds].sort());
      for (const [id, n] of needs) {
        expect(n.w, id).toBeGreaterThan(40);
        expect(n.w, id).toBeLessThanOrEqual(sb.width);
        expect(n.w / n.h, id).toBeCloseTo(sb.aspects[id]!, 1);
      }
    }
  });

  it('once the page has settled, every picture is inside its frame, in both languages and all shapes', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      for (const input of [STORY_INPUT, STORY_INPUT_AR]) {
        const sb = buildStoryboard(input, { format, length: 'story' });
        const m = metricsOf(sb.width, sb.height, resolveStyle(sb.style, sb.brand, input.lang).radius);
        const log = newLog();
        const photos = photosOf(sb);
        const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
        const traced = new Map<unknown, string>([...photos].map(([id, bm]) => [bm.src, id] as const));
        for (const scene of playable(sb).filter((x) => x.kind === 'toothPhotos')) {
          const frames = sceneFrameList(scene, m, (_id, a) => a);
          const before = log.images.length;
          r.frame(Math.max(scene.start, scene.end - 1 / 30));
          for (const c of log.images.slice(before).filter((x) => traced.has(x.src))) {
            const id = traced.get(c.src)!;
            const mine = frames.filter((f) => f[0] === id).map((f) => ({ f: sb.rtl ? { ...f[2], x: sb.width - f[2].x - f[2].w } : f[2], r: f[3] }));
            const inside = (fr: Rect, rad: number) => {
              const pad = framePad(rad);
              const k = 0.015 * fr.w;
              return c.dest.x >= fr.x + pad - k && c.dest.y >= fr.y + pad - k && c.dest.x + c.dest.w <= fr.x + fr.w - pad + k && c.dest.y + c.dest.h <= fr.y + fr.h - pad + k;
            };
            expect(mine.some((x) => inside(x.f, x.r)), `${format}/${input.lang}/${scene.id}/${id}`).toBe(true);
          }
        }
      }
    }
  });

  it('the chart card and the words fit the film in every shape, and do not overlap', () => {
    for (const format of ['story', 'square', 'wide'] as const) {
      const sb = buildStoryboard(STORY_INPUT, { format, length: 'story' });
      const m = metricsOf(sb.width, sb.height, 40);
      const { chart, text } = toothRegions(m);
      for (const r of [chart, text]) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(sb.width);
        expect(r.y + r.h).toBeLessThanOrEqual(sb.height);
        expect(r.w).toBeGreaterThan(300);
        expect(r.h).toBeGreaterThan(150);
      }
      const apart = chart.x + chart.w <= text.x || text.x + text.w <= chart.x || chart.y + chart.h <= text.y || text.y + text.h <= chart.y;
      expect(apart, format).toBe(true);
    }
  });
});

describe('what is made once for the whole story', () => {
  it('the glow is painted once per colour into a small picture; sweeping the film makes no more pictures after the first tooth scene', () => {
    (globalThis as { Path2D?: unknown }).Path2D = FakePath2D;
    try {
      const sb = buildStoryboard(STORY_INPUT, { format: 'story', length: 'story' });
      let canvases = 0;
      const log = newLog();
      const counting = (w: number, h: number) => {
        canvases++;
        return fakeCanvas(w, h, log);
      };
      const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: counting as never });
      const first = sb.scenes.find((s) => s.id === 'tooth-1')!;
      r.frame(first.start + 3);
      r.frame(first.end - 1 / 30);
      const afterFirst = canvases;
      for (const t of frameTimes(sb.duration).filter((_, i) => i % 5 === 0)) r.frame(t);
      expect(canvases).toBeLessThan(60);
      // three tooth scenes in three colours: one more small picture for each colour, nothing per frame
      expect(canvases - afterFirst).toBeLessThan(30);
    } finally {
      (globalThis as { Path2D?: unknown }).Path2D = undefined;
    }
  });

  it('hands over into the tooth scene and out of it by blending two pictures, in every look', () => {
    for (const style of VIDEO_STYLE_IDS) {
      const sb = buildStoryboard(STORY_INPUT, { format: 'story', length: 'story', style });
      const on = playable(sb);
      const at = on.findIndex((s) => s.kind === 'tooth');
      expect(at).toBeGreaterThan(0);
      for (const next of [on[at]!, on[at + 1]!]) {
        const seconds = VIDEO_STYLES[style].transition.seconds;
        const log = newLog();
        const made: unknown[] = [];
        const mk = (w: number, h: number) => {
          const c = fakeCanvas(w, h, log);
          made.push(c);
          return c;
        };
        const r = createRenderer(fakeContext(log).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: mk as never });
        r.frame(next.start - 1 / 30);
        const before = log.images.length;
        r.frame(next.start + seconds / 2);
        const layers = log.images.slice(before).filter((c) => made.includes(c.src) && c.dest.w >= sb.width * 0.9 && c.dest.h >= sb.height * 0.9);
        expect(layers.length, `${style}/${next.id}`).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
