import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photoBoxes, rasterizeSvg, type RasterDeps } from '../stories/makeStories';
import { buildStorySlides } from '../stories/storySlides';
import { buildPreviewContext } from '../context';
import { journeyCase } from '../preview/fixtures';

const SVG = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7.5 13.333" width="1080" height="1920">` +
  Array.from({ length: n }, (_, i) => `<image data-op="image" href="data:image/png;base64,PHOTO${i}" x="1" y="${2 + i * 3}" width="3" height="2" preserveAspectRatio="xMidYMid meet"/>`).join('') +
  `<text>hello</text></svg>`;

/** A canvas that draws "nothing" for the first `blankDraws` draws (the photos were not ready) and then a picture with some variation. */
function fakes(blankDraws: number) {
  const log: string[] = [];
  let draws = 0;
  let current = 0;
  const deps: RasterDeps = {
    async loadImage(src) {
      log.push('load:' + (src.startsWith('data:') ? src.slice(-6) : 'svg'));
      return {} as CanvasImageSource;
    },
    createCanvas(w, h) {
      return {
        getContext: () => ({
          fillStyle: '',
          fillRect() {},
          drawImage() {
            draws++;
            current = draws;
            log.push('draw');
          },
          getImageData(_x, _y, w2, h2) {
            log.push('probe');
            const data = new Uint8ClampedArray(w2 * h2 * 4).fill(20);
            if (current > blankDraws) for (let i = 0; i < data.length; i += 4) data[i] = (i / 4) % 200; // a real picture: the pixels differ
            return { data };
          },
        }),
        toBlob(cb) {
          log.push('blob');
          cb(new Blob([`${w}x${h}`]));
        },
      };
    },
    async wait(ms) {
      log.push('wait:' + ms);
    },
  };
  return { deps, log, draws: () => draws };
}

describe('story rasteriser', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:svg');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('finds where the photos sit in the picture, in pixels', () => {
    expect(photoBoxes(SVG(2), 1080, 1920)).toEqual([
      { x: 144, y: 288, w: 432, h: 288 },
      { x: 144, y: 720, w: 432, h: 288 },
    ]);
    expect(photoBoxes('<svg viewBox="0 0 7.5 13.333"><image href="/brand/x.png" x="0" y="0" width="1" height="1"/></svg>', 1080, 1920)).toEqual([]);
  });

  it('decodes the embedded photos first, draws once and does not wait when the photos are there', async () => {
    const f = fakes(0);
    const blob = await rasterizeSvg(SVG(1), 1080, 1920, '000000', f.deps);
    expect(blob).toBeInstanceOf(Blob);
    expect(f.log).toEqual(['load:HOTO0=', 'load:svg', 'draw', 'probe', 'blob'].map((x) => (x === 'load:HOTO0=' ? 'load:' + 'PHOTO0'.slice(-6) : x)));
    expect(f.draws()).toBe(1);
  });

  it('draws again after a short, growing wait when the photo area came out empty, and stops as soon as it is right', async () => {
    const f = fakes(2);
    await rasterizeSvg(SVG(2), 1080, 1920, '000000', f.deps, { delayMs: 100 });
    expect(f.draws()).toBe(3);
    expect(f.log.filter((x) => x.startsWith('wait'))).toEqual(['wait:100', 'wait:200']);
    expect(f.log.at(-1)).toBe('blob');
  });

  it('gives up after a bounded number of tries and still returns the picture', async () => {
    const f = fakes(99);
    const blob = await rasterizeSvg(SVG(1), 1080, 1920, '000000', f.deps, { attempts: 3, delayMs: 10 });
    expect(blob).toBeInstanceOf(Blob);
    expect(f.draws()).toBe(3);
    expect(f.log.filter((x) => x.startsWith('wait'))).toHaveLength(2);
  });

  it('does not probe a picture that has no embedded photo', async () => {
    const f = fakes(99);
    await rasterizeSvg(SVG(0), 1080, 1920, '000000', f.deps);
    expect(f.draws()).toBe(1);
    expect(f.log).not.toContain('probe');
  });

  it('fails clearly when there is no canvas, and a photo that cannot be decoded does not stop the picture', async () => {
    const f = fakes(0);
    const noCanvas: RasterDeps = { ...f.deps, createCanvas: () => ({ getContext: () => null, toBlob() {} }) };
    await expect(rasterizeSvg(SVG(1), 10, 10, '000000', noCanvas)).rejects.toThrow('Canvas is not available');
    const g = fakes(0);
    const flaky: RasterDeps = {
      ...g.deps,
      loadImage: async (src) => {
        if (src.startsWith('data:')) throw new Error('bad photo');
        return {} as CanvasImageSource;
      },
    };
    await expect(rasterizeSvg(SVG(1), 1080, 1920, '000000', flaky)).resolves.toBeInstanceOf(Blob);
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
});

describe('story pictures: the treatment journey', () => {
  const storySteps = (mutate?: (f: ReturnType<typeof journeyCase>) => void, lang: 'en' | 'ar' = 'en') => {
    const f = journeyCase('ortho', { stages: 4, steps: 3, lang });
    f.c.output = { ...f.c.output, style: 'social' };
    mutate?.(f);
    const slide = buildStorySlides(buildPreviewContext(f.c, f.sp, f.photos)).find((s) => s.id === 'whatWeDid')!;
    const runs = slide.ops.find((op) => op[0] === 'text' && Array.isArray(op[1]))![1] as { text: string }[];
    return runs.map((r) => r.text);
  };

  it('puts a small tick before a step that is done, and leaves a skipped step out', () => {
    const lines = storySteps();
    // 4 stages × 3 steps in journey order: the first stage is all done, the second has one done and one skipped
    expect(lines.slice(0, 3).every((l) => l.startsWith('✓  '))).toBe(true);
    expect(lines[3]).toBe('✓  Check 2.1');
    expect(lines.join('|')).not.toContain('Prepare 2.2');
    expect(lines[4]).toBe('•  Place 2.3');
  });

  it('is the same list as before for a case that has not started (bullets only, nothing skipped, no tick)', () => {
    const f = journeyCase('ortho', { stages: 4, steps: 3 });
    delete f.c.journey;
    f.c.output = { ...f.c.output, style: 'social' };
    const slide = buildStorySlides(buildPreviewContext(f.c, f.sp, f.photos)).find((s) => s.id === 'whatWeDid')!;
    const runs = (slide.ops.find((op) => op[0] === 'text' && Array.isArray(op[1]))![1] as { text: string }[]).map((r) => r.text);
    expect(runs.every((t) => t.startsWith('•  '))).toBe(true);
  });
});
