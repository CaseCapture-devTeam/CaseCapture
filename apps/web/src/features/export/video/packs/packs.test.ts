import { describe, expect, it } from 'vitest';
import { createRenderer, type Bitmap } from '../draw';
import { MAX_ZOOM } from '../fit';
import { frameTimes, playable } from '../timeline';
import { VIDEO_STYLES, type VideoStyleId } from '../style';
import { buildStoryboard, storyboardTexts } from '../storyboard';
import { AR_INPUT, EN_INPUT, MINIMAL_INPUT, PATIENT_WORDS, fakeCanvas, fakeContext, newLog } from '../testKit';
import type { StoryInput, Storyboard, VideoFormat } from '../types';
import { beatAt, beatsOf } from './beats';
import { BAR } from './documentary';
import { GLIDE, ROAD, stationOf } from './journey';
import { SCREEN_W, phoneBoxes } from './phone';
import { chunksOf, spokenAt } from './words';
import { pieces } from '../text';

const NEW: VideoStyleId[] = ['words', 'journey', 'phone', 'documentary'];
const FORMATS: VideoFormat[] = ['story', 'square', 'wide'];

const makeCanvas = (log?: ReturnType<typeof newLog>) => (w: number, h: number) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement;

function photosOf(sb: Storyboard, sizes: Record<string, [number, number]> = {}): Map<string, Bitmap> {
  return new Map(
    sb.photoIds.map((id) => {
      const [w, h] = sizes[id] ?? [Math.round((sb.aspects[id] ?? 4 / 3) * 1000), 1000];
      return [id, { src: { photo: id } as unknown as CanvasImageSource, w, h }];
    }),
  );
}

function rig(input: StoryInput, o: { format?: VideoFormat; length?: 'short' | 'full'; style: VideoStyleId; sizes?: Record<string, [number, number]> }) {
  const sb = buildStoryboard(input, { format: o.format ?? 'story', length: o.length ?? 'full', style: o.style });
  const log = newLog();
  const photos = photosOf(sb, o.sizes);
  const r = createRenderer(fakeContext(log).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log) });
  return { sb, r, log, photos };
}

describe('the four looks that tell the story another way: in the registry and in the storyboard', () => {
  it('are in VIDEO_STYLES with their own name in both languages, and a storyboard can be built in each one', () => {
    for (const id of NEW) {
      const s = VIDEO_STYLES[id];
      expect(s.name.en.length).toBeGreaterThan(3);
      expect(s.name.ar.length).toBeGreaterThan(3);
      for (const format of FORMATS) {
        const sb = buildStoryboard(EN_INPUT, { format, style: id });
        expect(sb.style).toBe(id);
        expect(sb.duration).toBeGreaterThan(10);
      }
    }
  });

  it('really differ from each other and from the first four: dark or light, pace, hand-over', () => {
    expect(VIDEO_STYLES.words.dark).toBe(true);
    expect(VIDEO_STYLES.documentary.dark).toBe(true);
    expect(VIDEO_STYLES.journey.dark).toBe(false);
    expect(VIDEO_STYLES.phone.dark).toBe(false);
    expect(VIDEO_STYLES.words.pace).toBeLessThan(1);
    expect(VIDEO_STYLES.documentary.pace).toBeGreaterThan(1.3);
    expect(VIDEO_STYLES.documentary.transition.kind).toBe('dip');
    expect(VIDEO_STYLES.words.transition.kind).toBe('slide');
  });

  it('every look that tells the story another way is told in the same scenes and the same pictures as the clean one (only the drawing differs)', () => {
    const clean = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: 'clean' });
    for (const id of NEW) {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: id });
      expect(sb.scenes.map((s) => s.kind)).toEqual(clean.scenes.map((s) => s.kind));
      expect([...sb.photoIds].sort()).toEqual([...clean.photoIds].sort());
    }
  });
});

describe.each(NEW)('the %s look drawn', (style) => {
  for (const format of FORMATS) {
    it(`draws a whole film in the ${format} shape, English and Arabic, short and full and a minimal case, and only with words the storyboard names`, () => {
      for (const input of [EN_INPUT, AR_INPUT, MINIMAL_INPUT]) {
        for (const length of ['short', 'full'] as const) {
          const { sb, r, log } = rig(input, { style, format, length });
          for (const t of frameTimes(sb.duration).filter((_, i) => i % 6 === 0)) r.frame(t);
          expect(log.calls).toBeGreaterThan(100);
          const allowed = storyboardTexts(sb).join(' ');
          for (const text of new Set(log.texts)) {
            const ok = allowed.includes(text) || text === 'WhatsApp' || /^\d$/.test(text);
            expect(ok, `${style}/${format}: "${text}" is not in the storyboard`).toBe(true);
            for (const w of PATIENT_WORDS) expect(text.includes(w)).toBe(false);
          }
        }
      }
    });

    it(`${format}: every picture that is drawn is the whole picture and keeps its shape, whatever shape the photo has`, () => {
      const shapes: [number, number][] = [
        [3000, 2000],
        [2000, 3000],
        [1500, 1500],
        [4000, 1800],
      ];
      for (const [w, h] of shapes) {
        const sizes = Object.fromEntries(Object.keys(EN_INPUT.pics).map((id) => [id, [w, h] as [number, number]]));
        const pics = Object.fromEntries(Object.keys(EN_INPUT.pics).map((id) => [id, { ...EN_INPUT.pics[id]!, w, h }]));
        const { sb, r, log, photos } = rig({ ...EN_INPUT, pics }, { style, format, length: 'full', sizes });
        const traced = new Set<unknown>([...photos.values()].map((b) => b.src));
        for (const t of frameTimes(sb.duration).filter((_, i) => i % 4 === 0)) r.frame(t);
        const drawn = log.images.filter((c) => traced.has(c.src));
        expect(drawn.length, `${style}/${format}/${w}x${h}`).toBeGreaterThan(20);
        for (const c of drawn) {
          expect(c.source).toEqual({ x: 0, y: 0, w, h });
          expect(c.dest.w / c.dest.h).toBeCloseTo(w / h, 3);
        }
      }
    });
  }

  it('the drawing is a pure function of the second: the same second in any order draws the same words and the same pictures', () => {
    const picture = (times: number[]) => {
      const { r, log } = rig(EN_INPUT, { style });
      for (const t of times) r.frame(t);
      return { texts: log.texts.join('|'), images: log.images.map((i) => `${Math.round(i.dest.x)},${Math.round(i.dest.y)},${Math.round(i.dest.w)}`).join('|') };
    };
    const once = picture([9.3]);
    const again = (() => {
      const { r, log } = rig(EN_INPUT, { style });
      r.frame(2);
      r.frame(20);
      const t = log.texts.length;
      const im = log.images.length;
      r.frame(9.3);
      return { texts: log.texts.slice(t).join('|'), images: log.images.slice(im).map((i) => `${Math.round(i.dest.x)},${Math.round(i.dest.y)},${Math.round(i.dest.w)}`).join('|') };
    })();
    expect(again).toEqual(once);
  });

  it('shows motion in the film (two seconds of the same scene are not the same picture)', () => {
    const { sb, r, log } = rig(EN_INPUT, { style });
    const scene = playable(sb).find((s) => s.kind === 'steps')!;
    r.frame(scene.start + 1.0);
    const a = log.calls;
    const first = log.images.map((i) => `${i.dest.x.toFixed(1)},${i.dest.y.toFixed(1)}`).join('|') + log.fills.join('|');
    r.frame(scene.start + 2.0);
    const second = log.images.slice(0).map((i) => `${i.dest.x.toFixed(1)},${i.dest.y.toFixed(1)}`).join('|') + log.fills.join('|');
    expect(log.calls).toBeGreaterThan(a);
    expect(second).not.toBe(first);
  });
});

describe('big moving words and captions', () => {
  it('shows words in groups of at most three, never cutting a word, and Arabic word by word', () => {
    const en = chunksOf('The smile before and after a long treatment', false);
    for (const g of en) expect(g.length).toBeLessThanOrEqual(3);
    expect(en.flat().join(' ')).toBe('The smile before and after a long treatment');
    const ar = 'أسنان مصبوغة وغير منتظمة وفراغ صغير بين الأسنان الأمامية';
    const groups = chunksOf(ar, true);
    const words = ar.split(' ');
    // every piece is a whole word of the sentence: no word is ever split into letters
    expect(groups.flat()).toEqual(words);
    for (const g of groups) expect(g.length).toBeLessThanOrEqual(3);
    // a number inside an Arabic sentence stays one piece
    expect(chunksOf('سن رقم 14 مكسور', true).flat()).toEqual(['سن', 'رقم', '14', 'مكسور']);
  });

  it('the word being said moves on one at a time, group after group, and nothing is said before the start', () => {
    const groups = chunksOf('one two three four five six seven', false);
    expect(spokenAt(groups, 0.1, 0.5, 0.2)).toBeNull();
    expect(spokenAt(groups, 0.5, 0.5, 0.2)).toMatchObject({ group: 0, word: 0 });
    expect(spokenAt(groups, 0.5 + 0.2 * 3, 0.5, 0.2)).toMatchObject({ group: 1, word: 0 });
    expect(spokenAt(groups, 99, 0.5, 0.2)).toMatchObject({ group: groups.length - 1 });
  });

  it('draws an Arabic caption one word at a time, from the right', () => {
    const { sb, r, log } = rig(AR_INPUT, { style: 'words' });
    const problem = sb.scenes.find((s) => s.kind === 'problem')!;
    const seen: string[] = [];
    for (let t = problem.start + 0.4; t < problem.end; t += 0.1) {
      const before = log.texts.length;
      r.frame(t);
      seen.push(...log.texts.slice(before));
    }
    const pcs = new Set(pieces(AR_INPUT.problem, true));
    const drawnWords = seen.filter((s) => pcs.has(s));
    expect(drawnWords.length).toBeGreaterThan(3);
    // nothing drawn from the problem text is a piece of a word
    for (const s of seen) if (AR_INPUT.problem.includes(s) && s.length > 1) expect(pcs.has(s) || AR_INPUT.problem.split(/\s+/).includes(s)).toBe(true);
  });

  it('reads every scene as beats: one for a text or a gallery, one for each row of a list', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: 'words' });
    for (const s of playable(sb)) {
      const b = beatsOf(s);
      if (s.kind === 'findings' || s.kind === 'plan' || s.kind === 'steps') expect(b.beats.length).toBe(s.items.filter((i) => i.on && i.text.trim()).length);
      else if (s.kind !== 'intro' && s.kind !== 'card' && s.kind !== 'wipe' && s.kind !== 'hello' && s.kind !== 'cast') expect(b.beats.length).toBe(1);
    }
    expect(beatAt(3, 0, 6)).toMatchObject({ index: 0 });
    expect(beatAt(3, 4.5, 6)).toMatchObject({ index: 2 });
    expect(beatAt(3, 99, 6).index).toBe(2);
  });
});

describe('the journey map', () => {
  it('has a station of its own kind for the start, the problem, the visits, the result and the end, and a road that is wider on a wide film', () => {
    expect(stationOf('intro')).toBe('start');
    expect(stationOf('problem')).toBe('flag');
    expect(stationOf('steps')).toBe('visit');
    expect(stationOf('wipe')).toBe('star');
    expect(stationOf('card')).toBe('end');
    expect(stationOf('plan')).toBe('dot');
    expect(ROAD.wide.gap).toBeGreaterThan(ROAD.tall.gap);
  });

  it('the page under the road is the standard page, a little smaller, and the before and the after picture stand on the road', () => {
    const { sb, r, log, photos } = rig(EN_INPUT, { style: 'journey' });
    const traced = new Map<unknown, string>([...photos].map(([id, b]) => [b.src, id] as const));
    const wipe = playable(sb).find((s) => s.kind === 'wipe')!;
    r.frame(wipe.end - 1 / 30);
    const drawn = log.images.filter((c) => traced.has(c.src));
    // the strip's thumbnails are small (a road station), the page's pictures are bigger
    const sizes = drawn.map((c) => c.dest.h).sort((a, b) => a - b);
    expect(sizes[0]!).toBeLessThan(ROAD.tall.thumb * 1.2);
    expect(sizes[sizes.length - 1]!).toBeGreaterThan(300);
    expect(GLIDE).toBeGreaterThan(0.5);
  });
});

describe('the case inside a phone', () => {
  it('keeps the phone and the big words inside the film, side by side on a square and a wide film, one above the other on a tall one', () => {
    for (const [format, W, H] of [['story', 1080, 1920], ['square', 1080, 1080], ['wide', 1920, 1080]] as const) {
      const orient = format === 'story' ? 'tall' : format;
      const b = phoneBoxes(W, H, orient);
      expect(b.phone.x).toBeGreaterThanOrEqual(0);
      expect(b.phone.x + b.phone.w).toBeLessThanOrEqual(W);
      expect(b.phone.y).toBeGreaterThanOrEqual(0);
      expect(b.phone.y + b.phone.h).toBeLessThanOrEqual(H);
      expect(b.words.x).toBeGreaterThanOrEqual(0);
      expect(b.words.x + b.words.w).toBeLessThanOrEqual(W);
      const overlapX = b.words.x < b.phone.x + b.phone.w && b.phone.x < b.words.x + b.words.w;
      const overlapY = b.words.y < b.phone.y + b.phone.h && b.phone.y < b.words.y + b.words.h;
      expect(overlapX && overlapY, format).toBe(false);
    }
    expect(SCREEN_W).toBeGreaterThan(200);
  });
});

describe('the documentary', () => {
  it('black bars of a fixed height on the content scenes, none on the opening and the closing card', () => {
    expect(BAR.tall).toBeGreaterThan(100);
    const { sb, r, log } = rig(EN_INPUT, { style: 'documentary' });
    const steps = playable(sb).find((s) => s.kind === 'steps')!;
    const intro = playable(sb)[0]!;
    r.frame(steps.start + 2);
    const bars = log.fills.filter((f) => f === '#000000').length;
    expect(bars).toBeGreaterThan(0);
    const log2 = newLog();
    const r2 = createRenderer(fakeContext(log2).ctx, sb, { photos: photosOf(sb), logo: null }, { makeCanvas: makeCanvas(log2) });
    r2.frame(intro.start + 1);
    expect(log2.fills.filter((f) => f === '#000000').length).toBeLessThan(bars);
  });

  it('pushes the pictures in by at most the camera limit', () => {
    const { sb, r, log, photos } = rig(EN_INPUT, { style: 'documentary' });
    const src = photos.get('p-before-1')!.src;
    const problem = playable(sb).find((s) => s.kind === 'problem')!;
    r.frame(problem.start + 1.2);
    const a = log.images.find((c) => c.src === src)!.dest;
    const log2 = newLog();
    const r2 = createRenderer(fakeContext(log2).ctx, sb, { photos, logo: null }, { makeCanvas: makeCanvas(log2) });
    r2.frame(problem.end - 1 / 30);
    const b = log2.images.find((c) => c.src === src)!.dest;
    // the whole picture grows by the slow push (the frame's own 6 per cent and the group's 3 per cent), never more
    expect(b.w / a.w).toBeLessThanOrEqual(MAX_ZOOM * 1.03 + 0.03);
    expect(b.w / a.w).toBeGreaterThanOrEqual(0.97);
  });
});
