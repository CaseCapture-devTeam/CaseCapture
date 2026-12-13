import { afterEach, describe, expect, it } from 'vitest';
import { identityRecipe, type EditRecipe } from '@casecapture/shared';
import { renderInBackground } from '../pipeline';
import { installFakeBrowser, installFakeDomCanvas, type FakeBrowser } from './canvasMock';
import { needsPageFonts, renderEdited, renderOriginal, renderRecipe } from './render';

let fake: FakeBrowser | null = null;
let dom: ReturnType<typeof installFakeDomCanvas> | null = null;
afterEach(() => {
  fake?.restore();
  dom?.restore();
  fake = dom = null;
});

const recipe = (over: Partial<EditRecipe> = {}): EditRecipe => ({ ...identityRecipe(), ...over });
const blob = (size: number, type = 'image/jpeg') => new Blob([new Uint8Array(size)], { type });
const names = (c: { ctx: { calls: { name: string }[] } }) => c.ctx.calls.map((x) => x.name);

describe('renderEdited: size and format', () => {
  it('caps the long side at 2560 and makes a 480px thumbnail; JPEG at 0.86 and 0.8', async () => {
    fake = installFakeBrowser([{ w: 4000, h: 3000 }]);
    const out = await renderEdited(blob(10), recipe({ crop: { x: 0, y: 0, w: 1, h: 1 }, brightness: 0 }));
    expect(out).toMatchObject({ w: 2560, h: 1920, mime: 'image/jpeg' });
    const [big, small] = fake.canvases;
    expect(big!.created).toEqual({ w: 2560, h: 1920 });
    expect(big!.encoded).toEqual([{ type: 'image/jpeg', quality: 0.86 }]);
    expect(small!.created).toEqual({ w: 480, h: 360 });
    expect(small!.encoded).toEqual([{ type: 'image/jpeg', quality: 0.8 }]);
    expect(out.blob.type).toBe('image/jpeg');
  });

  it('never makes a picture bigger than the source', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const out = await renderEdited(blob(10), recipe());
    expect(out).toMatchObject({ w: 800, h: 600 });
    expect(fake.canvases[1]!.created).toEqual({ w: 480, h: 360 });
    fake.restore();
    fake = installFakeBrowser([{ w: 300, h: 200 }]);
    const tiny = await renderEdited(blob(10), recipe());
    expect(tiny).toMatchObject({ w: 300, h: 200 });
    expect(fake.canvases[1]!.created).toEqual({ w: 300, h: 200 });
  });

  it('a crop sets the size: a quarter turn swaps the sides, a crop keeps only its part (at its own pixels, still capped)', async () => {
    fake = installFakeBrowser([{ w: 4000, h: 3000 }]);
    expect(await renderEdited(blob(10), recipe({ rotate90: 1 }))).toMatchObject({ w: 1920, h: 2560 });
    fake.restore();
    fake = installFakeBrowser([{ w: 4000, h: 3000 }]);
    expect(await renderEdited(blob(10), recipe({ crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } }))).toMatchObject({ w: 2000, h: 1500 });
    fake.restore();
    fake = installFakeBrowser([{ w: 4000, h: 3000 }]);
    expect(await renderEdited(blob(10), recipe({ crop: { x: 0, y: 0, w: 0.5, h: 0.25 } }), { max: 1000 })).toMatchObject({ w: 1000, h: 375 });
  });

  it('a small PNG stays a PNG, a big one or a JPEG becomes a JPEG', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const png = await renderEdited(blob(1000, 'image/png'), recipe({ brightness: 5 }));
    expect(png.mime).toBe('image/png');
    expect(fake.canvases[0]!.encoded[0]!.type).toBe('image/png');
    // No white fill behind a PNG (it may be see-through).
    expect(fake.canvases[0]!.ctx.calls.some((c) => c.name === 'fillRect' && c.args[0] === 0 && c.args[1] === 0)).toBe(false);
    fake.restore();
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    expect((await renderEdited(blob(2_000_000, 'image/png'), recipe())).mime).toBe('image/jpeg');
    fake.restore();
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const jpeg = await renderEdited(blob(1000, 'image/jpeg'), recipe());
    expect(jpeg.mime).toBe('image/jpeg');
    // A JPEG gets a solid white background first.
    expect(fake.canvases[0]!.ctx.calls.find((c) => c.name === 'fillRect')!.args).toEqual([0, 0, 800, 600]);
  });
});

describe('renderEdited: what is drawn, and the memory it frees', () => {
  it('draws the picture through the turn, mirror, straighten and crop, THEN the marks; brightness in between, a band at a time', async () => {
    fake = installFakeBrowser([{ w: 2000, h: 1000 }]);
    await renderEdited(
      blob(10),
      recipe({
        rotate90: 1,
        flipH: true,
        straighten: 3,
        crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 },
        brightness: 30,
        annotations: [
          { type: 'arrow', id: 'a', from: { x: 0.1, y: 0.1 }, to: { x: 0.8, y: 0.8 }, color: '#E53935', width: 0.008 },
          { type: 'ellipse', id: 'e', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, color: '#1E88E5', width: 0.008 },
          { type: 'pen', id: 'p', points: [[0.1, 0.1], [0.2, 0.3], [0.3, 0.2]], color: '#00C853', width: 0.008 },
        ],
      }),
    );
    const big = fake.canvases[0]!;
    const order = names(big);
    const draw = order.indexOf('drawImage');
    const adjust = order.indexOf('getImageData');
    const arrow = order.indexOf('moveTo');
    expect(draw).toBeGreaterThan(-1);
    expect(adjust).toBeGreaterThan(draw);
    expect(arrow).toBeGreaterThan(adjust);
    expect(order).toContain('ellipse');
    expect(order).toContain('quadraticCurveTo');
    // The picture is drawn at its own size (the geometry is in the transform).
    expect(big.ctx.calls.find((c) => c.name === 'drawImage')!.args.slice(1)).toEqual([0, 0, 2000, 1000]);
    // Rows are read in bands (a 1000x2000 crop output is 500x1000 px here: two bands of at most 256 rows... or fewer).
    const bands = big.ctx.calls.filter((c) => c.name === 'getImageData');
    expect(bands.length).toBeGreaterThanOrEqual(1);
    expect(bands.every((b) => (b.args[3] as number) <= 256)).toBe(true);
    const rowsCovered = bands.reduce((a, b) => a + (b.args[3] as number), 0);
    expect(rowsCovered).toBe(big.created.h);
  });

  it('leaves the pixels alone when brightness and contrast are untouched', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    await renderEdited(blob(10), recipe({ rotate90: 2 }));
    expect(names(fake.canvases[0]!)).not.toContain('getImageData');
  });

  it('frees what it used: its own decoded picture and the big canvas (before the thumbnail is encoded)', async () => {
    fake = installFakeBrowser([{ w: 4000, h: 3000 }]);
    await renderEdited(blob(10), recipe());
    expect(fake.bitmaps).toHaveLength(1);
    expect(fake.bitmaps[0]!.closed).toBe(true);
    expect(fake.canvases[0]).toMatchObject({ width: 0, height: 0 });
    expect(fake.canvases[1]).toMatchObject({ width: 0, height: 0 });
  });

  it('a picture handed in already decoded is not closed (it is the caller\'s)', async () => {
    fake = installFakeBrowser();
    const state = { closed: false };
    const bmp = { width: 800, height: 600, close: () => void (state.closed = true) } as unknown as ImageBitmap;
    const out = await renderEdited(bmp, recipe({ rotate90: 1 }));
    expect(out).toMatchObject({ w: 600, h: 800 });
    expect(state.closed).toBe(false);
  });

  it('frees the big canvas also when something fails', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const fail = fake.canvases;
    const proto = (globalThis as unknown as { OffscreenCanvas: { prototype: { convertToBlob: () => Promise<Blob> } } }).OffscreenCanvas.prototype;
    proto.convertToBlob = async () => {
      throw new Error('encode failed');
    };
    await expect(renderEdited(blob(10), recipe())).rejects.toThrow('encode failed');
    expect(fail[0]).toMatchObject({ width: 0, height: 0 });
    expect(fake.bitmaps[0]!.closed).toBe(true);
  });
});

describe('text marks need the page', () => {
  const text: EditRecipe = recipe({ annotations: [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'Caries', color: '#FFFFFF', size: 0.045 }] });

  it('says so', () => {
    expect(needsPageFonts(text)).toBe(true);
    expect(needsPageFonts(recipe())).toBe(false);
  });

  it('a picture with words is drawn on the page\'s own canvas (where the fonts are), words in the font stack, both directions of script', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    dom = installFakeDomCanvas();
    const arabic = recipe({ annotations: [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'تسوس', color: '#E53935', size: 0.045 }, ...text.annotations] });
    const out = await renderEdited(blob(10), arabic);
    expect(out).toMatchObject({ w: 800, h: 600 });
    // The big picture was NOT an offscreen canvas.
    expect(fake.canvases.length).toBe(1); // only the thumbnail
    const big = dom.canvases[0]!;
    const set = big.ctx.calls.filter((c) => c.name === 'set:direction').map((c) => c.args[0]);
    expect(set).toEqual(['rtl', 'ltr']);
    expect(big.ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0])).toEqual(['تسوس', 'Caries']);
    expect(big.ctx.calls.filter((c) => c.name === 'set:font').every((c) => String(c.args[0]).includes('IBM Plex Sans Arabic'))).toBe(true);
  });
});

describe('renderOriginal and renderRecipe', () => {
  it('a recipe that changes nothing keeps the picture byte for byte and only makes the thumbnail', async () => {
    fake = installFakeBrowser([{ w: 2000, h: 1500 }]);
    const src = blob(77);
    const out = await renderRecipe(src, identityRecipe());
    expect(out.blob).toBe(src);
    expect(out).toMatchObject({ w: 2000, h: 1500, mime: 'image/jpeg' });
    expect(fake.canvases).toHaveLength(1);
    expect(fake.canvases[0]!.created.w).toBe(480);
    expect(fake.bitmaps[0]!.closed).toBe(true);
  });

  it('an oversized "original" (not from this app) is scaled down like any other picture', async () => {
    fake = installFakeBrowser([{ w: 6000, h: 4000 }]);
    const out = await renderOriginal(blob(5));
    expect(out).toMatchObject({ w: 2560, h: 1707 });
    expect(out.blob.type).toBe('image/jpeg');
  });

  it('anything else is a real render', async () => {
    fake = installFakeBrowser([{ w: 2000, h: 1500 }]);
    const src = blob(77);
    const out = await renderRecipe(src, recipe({ flipH: true }));
    expect(out.blob).not.toBe(src);
    expect(fake.canvases).toHaveLength(2);
  });
});

describe('renderInBackground without a worker', () => {
  it('falls back to rendering on the page (as for photos being added)', async () => {
    fake = installFakeBrowser([{ w: 1000, h: 800 }]);
    expect(typeof Worker).toBe('undefined');
    const out = await renderInBackground(blob(10), recipe({ rotate90: 1 }));
    expect(out).toMatchObject({ w: 800, h: 1000 });
  });

  it('also for a picture with words', async () => {
    fake = installFakeBrowser([{ w: 1000, h: 800 }]);
    dom = installFakeDomCanvas();
    const out = await renderInBackground(blob(10), recipe({ annotations: [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'x', color: '#FFFFFF', size: 0.045 }] }));
    expect(out).toMatchObject({ w: 1000, h: 800 });
  });
});
