import { describe, expect, it } from 'vitest';
import { createRenderer, type Bitmap } from './draw';
import { buildStoryboard, storyboardTexts } from './storyboard';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT, PATIENT_WORDS, fakeCanvas, fakeContext } from './testKit';
import type { StoryInput } from './types';

const deps = { makeCanvas: (w: number, h: number) => fakeCanvas(w, h) as unknown as HTMLCanvasElement };

const photosOf = (ids: readonly string[]): Map<string, Bitmap> => new Map(ids.map((id) => [id, { src: {} as CanvasImageSource, w: 1200, h: 900 }]));

/** Every text the renderer draws over the whole film (every quarter of a second), and how many times it drew. */
function drawnTexts(input: StoryInput, format: 'story' | 'square') {
  const sb = buildStoryboard(input, format);
  const { ctx, log } = fakeContext();
  const r = createRenderer(ctx, sb, { photos: photosOf(sb.photoIds), logo: null }, deps);
  for (let t = 0; t <= sb.duration + 0.5; t += 0.25) r.frame(t);
  return { sb, texts: new Set(log.texts), all: log.texts, calls: log.calls };
}

describe('drawing the film', () => {
  it('draws every second of a full story in English without a failure', () => {
    const { sb, calls } = drawnTexts(EN_INPUT, 'story');
    expect(calls).toBeGreaterThan(sb.duration * 10);
  });

  it('draws the square, a minimal case and an Arabic film too', () => {
    expect(drawnTexts(EN_INPUT, 'square').calls).toBeGreaterThan(100);
    expect(drawnTexts(MINIMAL_INPUT, 'story').calls).toBeGreaterThan(100);
    expect(drawnTexts(AR_INPUT, 'story').calls).toBeGreaterThan(100);
    expect(drawnTexts(AR_INPUT, 'square').calls).toBeGreaterThan(100);
  });

  it('draws a time before the start and after the end as the first and the last picture', () => {
    const sb = buildStoryboard(EN_INPUT, 'story');
    const { ctx } = fakeContext();
    const r = createRenderer(ctx, sb, { photos: photosOf(sb.photoIds), logo: null }, deps);
    expect(() => {
      r.frame(-3);
      r.frame(sb.duration + 99);
    }).not.toThrow();
  });

  it('draws only words that the storyboard names (a word set made from the allow-listed input), word by word or whole', () => {
    for (const input of [EN_INPUT, AR_INPUT, MINIMAL_INPUT]) {
      const { sb, texts } = drawnTexts(input, 'story');
      const allowed = storyboardTexts(sb).join(' ');
      for (const t of texts) {
        // a drawn piece is a word of an allowed text, or a piece of it (the "WhatsApp" label, an arrow, a digit)
        const ok = allowed.includes(t) || ['↔', 'WhatsApp'].includes(t) || /^\d$/.test(t);
        expect(ok, `"${t}" is not in the storyboard`).toBe(true);
      }
    }
  });

  it('never draws a word of the patient, even when the case was full of them', () => {
    const dirty: StoryInput = { ...EN_INPUT };
    for (const input of [dirty, AR_INPUT]) {
      const { texts } = drawnTexts(input, 'story');
      for (const t of texts) for (const w of PATIENT_WORDS) expect(t.includes(w)).toBe(false);
    }
  });

  it('draws the SAMPLE mark on a sample, and only then', () => {
    expect(drawnTexts({ ...EN_INPUT, sample: true }, 'story').texts.has('SAMPLE')).toBe(true);
    expect(drawnTexts(EN_INPUT, 'story').texts.has('SAMPLE')).toBe(false);
  });

  it('draws the words of an Arabic film right to left (the first word of a line is the rightmost)', () => {
    const sb = buildStoryboard(AR_INPUT, 'story');
    const { ctx, log } = fakeContext();
    const xs: { s: string; x: number }[] = [];
    const proxy = new Proxy(ctx, {
      get(t, p) {
        if (p === 'fillText') return (s: string, x: number) => xs.push({ s, x });
        return (t as never)[p];
      },
    });
    const r = createRenderer(proxy, sb, { photos: photosOf(sb.photoIds), logo: null }, deps);
    const problem = sb.scenes.find((s) => s.kind === 'problem')!;
    r.frame(problem.start + 3);
    void log;
    const body = xs.filter((x) => ['أسنان', 'مصبوغة', 'وغير'].includes(x.s));
    expect(body.length).toBeGreaterThanOrEqual(2);
    const first = body.find((x) => x.s === 'أسنان')!;
    const second = body.find((x) => x.s === 'مصبوغة')!;
    expect(first.x).toBeGreaterThan(second.x);
  });

  it('the drawing is a pure function of the second: the same second twice draws the same words', () => {
    const sb = buildStoryboard(EN_INPUT, 'story');
    const run = () => {
      const { ctx, log } = fakeContext();
      createRenderer(ctx, sb, { photos: photosOf(sb.photoIds), logo: null }, deps).frame(9.3);
      return log.texts.join('|');
    };
    expect(run()).toBe(run());
  });
});
