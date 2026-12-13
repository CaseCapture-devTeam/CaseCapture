import { afterEach, describe, expect, it } from 'vitest';
import { defaultBeforeAfterLayout, type BeforeAfterLayout } from '@casecapture/shared';
import { installFakeBrowser, installFakeDomCanvas, makeFakeCtx, type FakeBrowser } from './canvasMock';
import { compositeGeometry, coverRect, dragPan, paintComposite, renderComposite, zoomAbout } from './composite';

let fake: FakeBrowser | null = null;
let dom: ReturnType<typeof installFakeDomCanvas> | null = null;
afterEach(() => {
  fake?.restore();
  dom?.restore();
  fake = dom = null;
});

const layout = (over: Partial<BeforeAfterLayout> = {}): BeforeAfterLayout => ({ ...defaultBeforeAfterLayout('Before', 'After'), ...over });
const close = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(d);
const blob = (type = 'image/jpeg') => new Blob([new Uint8Array(4)], { type });

describe('the size and place of the two halves', () => {
  it('two 4:3 photos side by side make two 4:3 halves of the same size; the picture is never scaled up', () => {
    const g = compositeGeometry({ w: 1600, h: 1200 }, { w: 1600, h: 1200 }, layout({ divider: false }), Number.POSITIVE_INFINITY);
    expect(g.cells[0]).toEqual({ x: 0, y: 0, w: 1600, h: 1200 });
    expect(g.cells[1]).toEqual({ x: 1600, y: 0, w: 1600, h: 1200 });
    expect(g).toMatchObject({ w: 3200, h: 1200, divider: null, scale: 1 });
  });

  it('a thin divider sits between the halves; both halves stay equal', () => {
    const g = compositeGeometry({ w: 1600, h: 1200 }, { w: 1600, h: 1200 }, layout({ divider: true }), Number.POSITIVE_INFINITY);
    expect(g.divider).not.toBeNull();
    expect(g.divider!.w).toBeGreaterThanOrEqual(2);
    expect(g.cells[0].w).toBe(g.cells[1].w);
    expect(g.cells[0].x + g.cells[0].w).toBe(g.divider!.x);
    expect(g.divider!.x + g.divider!.w).toBe(g.cells[1].x);
    expect(g.w).toBe(g.cells[1].x + g.cells[1].w);
  });

  it('stacked: the halves are one above the other and fill the full width', () => {
    const g = compositeGeometry({ w: 1600, h: 1200 }, { w: 1600, h: 1200 }, layout({ orientation: 'stacked', divider: true }), Number.POSITIVE_INFINITY);
    expect(g.cells[0]).toMatchObject({ x: 0, y: 0, w: 1600, h: 1200 });
    expect(g.cells[1].y).toBe(g.cells[0].h + g.divider!.h);
    expect(g.divider).toMatchObject({ x: 0, w: 1600 });
    expect(g.h).toBe(g.cells[1].y + g.cells[1].h);
  });

  it('the whole is scaled down to the size limit (2560 on the long side), both layouts, at the same shape', () => {
    const side = compositeGeometry({ w: 2560, h: 1920 }, { w: 2560, h: 1920 }, layout({ divider: false }));
    expect(Math.max(side.w, side.h)).toBe(2560);
    expect(side.w).toBe(2560);
    expect(side.h).toBe(960);
    close(side.scale, 0.5, 1e-9);
    const stacked = compositeGeometry({ w: 2560, h: 1920 }, { w: 2560, h: 1920 }, layout({ orientation: 'stacked', divider: false }));
    expect(stacked.h).toBe(2560);
    expect(stacked.w).toBe(1707);
    const small = compositeGeometry({ w: 400, h: 300 }, { w: 400, h: 300 }, layout({ divider: false }));
    expect(small.scale).toBe(1);
    expect(small.w).toBe(800);
  });

  it('different photos: the halves take the average shape, as big as BOTH photos allow without enlarging either', () => {
    const g = compositeGeometry({ w: 4000, h: 3000 }, { w: 1000, h: 750 }, layout({ divider: false }), Number.POSITIVE_INFINITY);
    expect(g.cells[0].w).toBeLessThanOrEqual(1000);
    expect(g.cells[0].h).toBeLessThanOrEqual(750);
    close(g.cells[0].w / g.cells[0].h, 4 / 3, 0.01);
    // A tall photo and a wide one meet halfway.
    const mixed = compositeGeometry({ w: 3000, h: 4000 }, { w: 4000, h: 3000 }, layout({ divider: false }), Number.POSITIVE_INFINITY);
    close(mixed.cells[0].w / mixed.cells[0].h, 1, 0.01);
    // Never absurd, whatever the photos are.
    const strip = compositeGeometry({ w: 5000, h: 500 }, { w: 5000, h: 500 }, layout({ divider: false }), Number.POSITIVE_INFINITY);
    expect(strip.cells[0].w / strip.cells[0].h).toBeLessThanOrEqual(2.0001);
  });
});

describe('a photo inside its half', () => {
  it('covers the half completely at every zoom, centred at pan 0', () => {
    for (const zoom of [1, 1.7, 4]) {
      const r = coverRect({ w: 1000, h: 500 }, { w: 400, h: 300 }, zoom, 0, 0);
      expect(r.w).toBeGreaterThanOrEqual(400 - 1e-6);
      expect(r.h).toBeGreaterThanOrEqual(300 - 1e-6);
      expect(r.x).toBeLessThanOrEqual(1e-9);
      expect(r.y).toBeLessThanOrEqual(1e-9);
      expect(r.x + r.w).toBeGreaterThanOrEqual(400 - 1e-6);
      expect(r.y + r.h).toBeGreaterThanOrEqual(300 - 1e-6);
      close(r.x, -(r.w - 400) / 2, 1e-9);
    }
  });

  it('panning moves between the two edges and never uncovers the half', () => {
    const left = coverRect({ w: 1000, h: 500 }, { w: 400, h: 300 }, 1, -1, 0);
    const right = coverRect({ w: 1000, h: 500 }, { w: 400, h: 300 }, 1, 1, 0);
    expect(left.x).toBe(-0);
    close(right.x, -(right.w - 400), 1e-9);
    const over = coverRect({ w: 1000, h: 500 }, { w: 400, h: 300 }, 1, 9, -9);
    expect(over).toEqual(coverRect({ w: 1000, h: 500 }, { w: 400, h: 300 }, 1, 1, -1));
  });

  it('a photo of the same shape fits exactly at zoom 1 (nothing to pan), and zooming gives room', () => {
    const exact = coverRect({ w: 800, h: 600 }, { w: 400, h: 300 }, 1, 0.7, 0.7);
    expect(exact).toEqual({ x: -0, y: -0, w: 400, h: 300 });
    const zoomed = coverRect({ w: 800, h: 600 }, { w: 400, h: 300 }, 2, 0, 0);
    expect(zoomed).toMatchObject({ w: 800, h: 600, x: -200, y: -150 });
  });

  it('dragging moves the picture with the finger, within its edges', () => {
    const side = { zoom: 2, panX: 0, panY: 0 };
    const img = { w: 800, h: 600 };
    const cell = { w: 400, h: 300 };
    const before = coverRect(img, cell, side.zoom, side.panX, side.panY);
    const moved = dragPan(side, img, cell, 50, -20);
    const after = coverRect(img, cell, moved.zoom, moved.panX, moved.panY);
    close(after.x, before.x + 50, 1e-9);
    close(after.y, before.y - 20, 1e-9);
    // Pulled too far: it stops at the edge.
    const far = dragPan(side, img, cell, 9999, 9999);
    expect(far).toEqual({ zoom: 2, panX: -1, panY: -1 });
    // Nothing to pan at zoom 1 for a photo of the same shape.
    expect(dragPan({ zoom: 1, panX: 0, panY: 0 }, img, cell, 30, 30)).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });

  it('zooming about a point keeps that point of the photo under the finger', () => {
    const img = { w: 800, h: 600 };
    const cell = { w: 400, h: 300 };
    const side = { zoom: 1.5, panX: 0.3, panY: -0.2 };
    const before = coverRect(img, cell, side.zoom, side.panX, side.panY);
    const fx = 0.7;
    const fy = 0.4;
    const u = (fx * cell.w - before.x) / before.w;
    const v = (fy * cell.h - before.y) / before.h;
    const z = zoomAbout(side, img, cell, 2.5, fx, fy);
    const after = coverRect(img, cell, z.zoom, z.panX, z.panY);
    close((fx * cell.w - after.x) / after.w, u, 1e-6);
    close((fy * cell.h - after.y) / after.h, v, 1e-6);
    expect(zoomAbout(side, img, cell, 99, 0.5, 0.5).zoom).toBe(4);
    expect(zoomAbout(side, img, cell, 0.1, 0.5, 0.5)).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });
});

describe('painting the made picture', () => {
  const imgs = (): Parameters<typeof paintComposite>[1] => ({ left: {} as CanvasImageSource, leftSize: { w: 1600, h: 1200 }, right: {} as CanvasImageSource, rightSize: { w: 1600, h: 1200 } });

  it('draws each photo inside its own half (clipped), the labels last; the same drawing at any size', () => {
    const ctx = makeFakeCtx();
    paintComposite(ctx as never, imgs(), layout({ divider: true }), 1600, 600);
    const names = ctx.calls.map((c) => c.name);
    expect(names.filter((x) => x === 'clip')).toHaveLength(2);
    expect(names.filter((x) => x === 'drawImage')).toHaveLength(2);
    expect(names.lastIndexOf('drawImage')).toBeLessThan(names.indexOf('fillText'));
    const text = ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    expect(text).toEqual(['Before', 'After']);
    const clips = ctx.calls.filter((c) => c.name === 'rect').map((c) => c.args as number[]).filter((a) => a.length === 4);
    // Scaled to the canvas: a half is a little under half of the width (the divider is between).
    expect(clips[0]![2]).toBeLessThan(800);
    expect(clips[0]![2]).toBeGreaterThan(780);
  });

  it('no labels when they are off or empty', () => {
    const off = makeFakeCtx();
    paintComposite(off as never, imgs(), layout({ showLabels: false }), 800, 300);
    expect(off.calls.some((c) => c.name === 'fillText')).toBe(false);
    const empty = makeFakeCtx();
    paintComposite(empty as never, imgs(), layout({ beforeLabel: '  ', afterLabel: '' }), 800, 300);
    expect(empty.calls.some((c) => c.name === 'fillText')).toBe(false);
  });

  it('labels typed in Arabic are drawn right-to-left', () => {
    const ctx = makeFakeCtx();
    paintComposite(ctx as never, imgs(), layout({ beforeLabel: 'قبل', afterLabel: 'After' }), 800, 300);
    expect(ctx.calls.filter((c) => c.name === 'set:direction').map((c) => c.args[0])).toEqual(['rtl', 'ltr']);
  });

  it('a zoomed half draws its photo bigger than the half and shifted by the pan', () => {
    const ctx = makeFakeCtx();
    paintComposite(ctx as never, imgs(), layout({ divider: false, showLabels: false, right: { zoom: 2, panX: 1, panY: 0 } }), 1600, 600);
    const draws = ctx.calls.filter((c) => c.name === 'drawImage').map((c) => c.args as number[]);
    expect(draws[0]!.slice(1)).toEqual([0, 0, 800, 600]);
    // Right half starts at x = 800; its photo is twice as wide and shifted left so the right edge shows.
    expect(draws[1]![3]).toBe(1600);
    expect(draws[1]![1]).toBe(800 - 800);
  });
});

describe('making the picture at full size', () => {
  it('decodes both photos, draws one canvas, caps at 2560, makes a 480px thumbnail and frees everything', async () => {
    fake = installFakeBrowser([{ w: 2560, h: 1920 }, { w: 2560, h: 1920 }]);
    const out = await renderComposite(blob(), blob(), layout({ showLabels: false, divider: false }));
    expect(out).toMatchObject({ w: 2560, h: 960, mime: 'image/jpeg' });
    expect(fake.canvases).toHaveLength(2);
    expect(fake.canvases[0]!.created).toEqual({ w: 2560, h: 960 });
    expect(fake.canvases[0]!.encoded).toEqual([{ type: 'image/jpeg', quality: 0.86 }]);
    expect(fake.canvases[1]!.created).toEqual({ w: 480, h: 180 });
    expect(fake.bitmaps).toHaveLength(2);
    expect(fake.bitmaps.every((b) => b.closed)).toBe(true);
    expect(fake.canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });

  it('stacked is tall, and a small pair is not enlarged', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const out = await renderComposite(blob(), blob(), layout({ orientation: 'stacked', showLabels: false, divider: false }));
    expect(out).toMatchObject({ w: 800, h: 1200 });
  });

  it('with labels it draws on the page\'s own canvas, where the fonts are', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    dom = installFakeDomCanvas();
    const out = await renderComposite(blob(), blob(), layout({ showLabels: true, divider: true }));
    expect(out.w).toBeGreaterThan(1600);
    expect(dom.canvases).toHaveLength(1);
    expect(dom.canvases[0]!.ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0])).toEqual(['Before', 'After']);
  });

  it('frees what it used also when something fails', async () => {
    fake = installFakeBrowser([{ w: 800, h: 600 }]);
    const proto = (globalThis as unknown as { OffscreenCanvas: { prototype: { convertToBlob: () => Promise<Blob> } } }).OffscreenCanvas.prototype;
    proto.convertToBlob = async () => {
      throw new Error('encode failed');
    };
    await expect(renderComposite(blob(), blob(), layout({ showLabels: false }))).rejects.toThrow('encode failed');
    expect(fake.bitmaps.every((b) => b.closed)).toBe(true);
    expect(fake.canvases[0]!.width).toBe(0);
  });
});
