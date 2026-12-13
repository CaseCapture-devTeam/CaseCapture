import { describe, expect, it } from 'vitest';
import { identityRecipe, type Annotation, type EditRecipe } from '@casecapture/shared';
import { makeFakeCtx } from './canvasMock';
import { applyAdjust, contrastOf, drawAnnotations, isRtlText, paintEdited } from './draw';

const recipe = (over: Partial<EditRecipe> = {}): EditRecipe => ({ ...identityRecipe(), ...over });
const names = (c: { calls: { name: string }[] }) => c.calls.map((x) => x.name);
const arrow: Annotation = { type: 'arrow', id: 'a', from: { x: 0.1, y: 0.5 }, to: { x: 0.9, y: 0.5 }, color: '#E53935', width: 0.01 };

describe('drawing marks', () => {
  it('sizes follow the long side of the picture, so a mark looks the same at any size', () => {
    const small = makeFakeCtx();
    const big = makeFakeCtx();
    drawAnnotations(small as never, [arrow], 400, 300);
    drawAnnotations(big as never, [arrow], 2000, 1500);
    const lw = (c: ReturnType<typeof makeFakeCtx>) => c.calls.find((x) => x.name === 'set:lineWidth')!.args[0] as number;
    expect(lw(small)).toBeCloseTo(4, 6);
    expect(lw(big)).toBeCloseTo(20, 6);
  });

  it('an arrow is a line with a filled head at the point', () => {
    const ctx = makeFakeCtx();
    drawAnnotations(ctx as never, [arrow], 1000, 500);
    expect(names(ctx)).toEqual(expect.arrayContaining(['moveTo', 'lineTo', 'stroke', 'closePath', 'fill']));
    const lines = ctx.calls.filter((c) => c.name === 'lineTo').map((c) => c.args as number[]);
    // The head's corners are behind the point (x = 900), the shaft ends inside the head.
    expect(lines.slice(1).every((a) => a[0]! < 900)).toBe(true);
  });

  it('an arrow of no length draws nothing', () => {
    const ctx = makeFakeCtx();
    drawAnnotations(ctx as never, [{ ...arrow, to: arrow.from }], 1000, 500);
    expect(names(ctx)).not.toContain('stroke');
  });

  it('a circle is an ellipse in pixels; a pen line is smooth; one dot is a dot', () => {
    const ctx = makeFakeCtx();
    drawAnnotations(
      ctx as never,
      [
        { type: 'ellipse', id: 'e', cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2, color: '#1E88E5', width: 0.008 },
        { type: 'pen', id: 'p', points: [[0.1, 0.1], [0.2, 0.3], [0.3, 0.2], [0.4, 0.4]], color: '#00C853', width: 0.008 },
        { type: 'pen', id: 'd', points: [[0.5, 0.5]], color: '#00C853', width: 0.008 },
      ],
      1000,
      500,
    );
    expect(ctx.calls.find((c) => c.name === 'ellipse')!.args).toEqual([500, 250, 100, 100, 0, 0, Math.PI * 2]);
    expect(names(ctx).filter((n) => n === 'quadraticCurveTo')).toHaveLength(2);
    expect(names(ctx)).toContain('arc');
  });

  it('words: a thin edge in the opposite tone without a background, a rounded background chip with one; several lines; right-to-left script', () => {
    const plain = makeFakeCtx();
    drawAnnotations(plain as never, [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'One\nTwo', color: '#FFD600', size: 0.05 }], 1000, 500);
    expect(names(plain).filter((n) => n === 'strokeText')).toHaveLength(2);
    expect(names(plain).filter((n) => n === 'fillText')).toHaveLength(2);
    expect(plain.calls.some((c) => c.name === 'set:strokeStyle' && c.args[0] === '#000000')).toBe(true);
    const chip = makeFakeCtx();
    drawAnnotations(chip as never, [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'Hi', color: '#FFFFFF', size: 0.05, bg: '#111111' }], 1000, 500);
    expect(names(chip)).not.toContain('strokeText');
    expect(chip.calls.some((c) => c.name === 'set:fillStyle' && c.args[0] === '#111111')).toBe(true);
    const ar = makeFakeCtx();
    drawAnnotations(ar as never, [{ type: 'text', id: 't', x: 0.1, y: 0.1, text: 'تسوس', color: '#FFFFFF', size: 0.05 }], 1000, 500);
    expect(ar.calls.find((c) => c.name === 'set:direction')!.args[0]).toBe('rtl');
    expect(isRtlText('تسوس')).toBe(true);
    expect(isRtlText('Caries 36')).toBe(false);
  });

  it('the mark being typed is left out of the picture (it is shown on top as a text box)', () => {
    const ctx = makeFakeCtx();
    drawAnnotations(ctx as never, [arrow, { type: 'text', id: 'typing', x: 0.1, y: 0.1, text: 'x', color: '#FFFFFF', size: 0.05 }], 1000, 500, 'typing');
    expect(names(ctx)).not.toContain('fillText');
    expect(names(ctx)).toContain('stroke');
  });

  it('picks black or white to read on a colour', () => {
    expect(contrastOf('#FFD600')).toBe('#000000');
    expect(contrastOf('#FFFFFF')).toBe('#000000');
    expect(contrastOf('#111111')).toBe('#ffffff');
    expect(contrastOf('#1E88E5')).toBe('#ffffff');
  });
});

describe('brightness and contrast on the pixels', () => {
  it('lifts the colours through the table and leaves the see-through part alone', () => {
    const ctx = makeFakeCtx();
    const data = new Uint8ClampedArray([100, 100, 100, 255, 10, 20, 30, 0]);
    (ctx as unknown as Record<string, unknown>).getImageData = () => ({ data });
    applyAdjust(ctx as never, 2, 1, 50, 0);
    expect(data[0]).toBeGreaterThan(100);
    expect(data[3]).toBe(255);
    expect(data[7]).toBe(0);
    expect(ctx.calls.some((c) => c.name === 'putImageData')).toBe(true);
  });

  it('does nothing when both are zero', () => {
    const ctx = makeFakeCtx();
    applyAdjust(ctx as never, 100, 100, 0, 0);
    expect(ctx.calls).toEqual([]);
  });
});

describe('painting the edited picture', () => {
  const SRC = { w: 2000, h: 1000 };
  const transform = (ctx: ReturnType<typeof makeFakeCtx>) => ctx.calls.filter((c) => ['scale', 'translate', 'rotate'].includes(c.name));

  it('turns the picture inside the frame: scale to the output, move to the crop, centre, straighten, mirror, quarter turns, back to the corner', () => {
    const ctx = makeFakeCtx();
    paintEdited(ctx as never, {} as CanvasImageSource, SRC, recipe({ rotate90: 1, flipH: true, straighten: 5, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 } }), 500, 800);
    const t = transform(ctx);
    expect(t.map((c) => c.name)).toEqual(['scale', 'translate', 'translate', 'rotate', 'scale', 'rotate', 'translate']);
    // The frame is 1000 x 2000 after a quarter turn; the crop is 500 x 800 of it: output 500x800 means a scale of 1.
    expect(t[0]!.args).toEqual([1, 1]);
    expect(t[1]!.args).toEqual([-100, -400]);
    expect(t[2]!.args).toEqual([500, 1000]);
    expect(t[3]!.args[0] as number).toBeCloseTo((5 * Math.PI) / 180, 9);
    expect(t[4]!.args).toEqual([-1, 1]);
    expect(t[5]!.args[0] as number).toBeCloseTo(Math.PI / 2, 9);
    expect(t[6]!.args).toEqual([-1000, -500]);
    expect(ctx.calls.find((c) => c.name === 'drawImage')!.args.slice(1)).toEqual([0, 0, 2000, 1000]);
  });

  it('no mirror, no turn: no extra steps; a see-through or a solid start', () => {
    const a = makeFakeCtx();
    paintEdited(a as never, {} as CanvasImageSource, SRC, recipe(), 1000, 500);
    expect(names(a)).toContain('clearRect');
    expect(names(a)).not.toContain('fillRect');
    const b = makeFakeCtx();
    paintEdited(b as never, {} as CanvasImageSource, SRC, recipe(), 1000, 500, { background: '#ffffff' });
    expect(names(b)).toContain('fillRect');
  });

  it('the whole-frame view (to crop) ignores the crop, and still draws the marks where the crop puts them', () => {
    const ctx = makeFakeCtx();
    paintEdited(ctx as never, {} as CanvasImageSource, SRC, recipe({ crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, annotations: [arrow] }), 1000, 500, { frameOnly: true });
    const t = transform(ctx);
    expect(t[0]!.args).toEqual([0.5, 0.5]); // 2000x1000 frame shown at 1000x500
    expect(t[1]!.args).toEqual([-0, -0]);
    // The marks come after the picture, scaled into the crop's corner.
    const order = names(ctx);
    expect(order.indexOf('stroke')).toBeGreaterThan(order.indexOf('drawImage'));
    const marks = ctx.calls.slice(ctx.calls.findIndex((c) => c.name === 'drawImage'));
    expect(marks.find((c) => c.name === 'translate')!.args).toEqual([1000, 500]);
  });
});
