import { describe, expect, it } from 'vitest';
import { createLightboxMath, lightboxMath as m, lightboxMathSource, type ZoomGeom, type ZoomState } from './lightboxZoom';

/** The picture is 800 x 500 on screen at fit size, centred in a 1000 x 800 lightbox. */
const g: ZoomGeom = { w: 800, h: 500, vw: 1000, vh: 800, ox: 100, oy: 150 };
const fit: ZoomState = { s: 1, x: 0, y: 0 };

describe('the photo viewer maths', () => {
  it('keeps the zoom between 1x and 6x, and treats junk as fit', () => {
    expect(m.clampScale(0.3)).toBe(1);
    expect(m.clampScale(2.5)).toBe(2.5);
    expect(m.clampScale(40)).toBe(6);
    expect(m.clampScale(Number.NaN)).toBe(1);
    expect(m.zoomAt(fit, 99, 10, 10).s).toBe(6);
    expect(m.zoomAt({ s: 3, x: -50, y: -50 }, 0.1, 10, 10).s).toBe(1);
  });

  it('zooming around a point keeps that point of the picture exactly where it was', () => {
    const at = { x: 620, y: 140 }; // where the finger is, measured from the picture's corner
    for (const start of [fit, { s: 2, x: -300, y: -120 }, { s: 4.2, x: -1500, y: -700 }]) {
      const before = m.toPicture(start, at.x, at.y);
      for (const target of [1.3, 2.5, 6, 1]) {
        const next = m.zoomAt(start, target, at.x, at.y);
        const after = m.toPicture(next, at.x, at.y);
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
      }
    }
  });

  it('centres a picture that is smaller than the screen, and never lets a bigger one leave it', () => {
    // at fit it sits where the layout put it
    expect(m.clampView(fit, g)).toEqual({ s: 1, x: 0, y: 0 });
    // slightly zoomed in: still smaller than the screen on both axes -> centred, a drag does nothing
    const small = m.clampView({ s: 1.2, x: 500, y: -500 }, g);
    expect(small.x).toBeCloseTo((1000 - 960) / 2 - 100, 6);
    expect(small.y).toBeCloseTo((800 - 600) / 2 - 150, 6);
    // 3x: 2400 x 1500, dragged way out to every side
    const far = (x: number, y: number) => m.clampView({ s: 3, x, y }, g);
    const topLeft = far(5000, 5000);
    expect(topLeft.x).toBe(-100); // the picture's left edge meets the screen's left edge
    expect(topLeft.y).toBe(-150);
    const bottomRight = far(-9000, -9000);
    expect(bottomRight.x).toBe(1000 - 100 - 2400); // its right edge meets the screen's right edge
    expect(bottomRight.y).toBe(800 - 150 - 1500);
    // a position already in range is left alone
    expect(far(-400, -300)).toEqual({ s: 3, x: -400, y: -300 });
    // and a scale outside the limits is brought back first
    expect(m.clampView({ s: 99, x: 0, y: 0 }, g).s).toBe(6);
  });

  it('says how far an un-clamped view is beyond each limit, and nothing for a view inside them', () => {
    // 3x: 2400 x 1500, so x may run from -1500 to -100 and y from -850 to -150 (see the clamp test above)
    const none = { left: 0, right: 0, top: 0, bottom: 0 };
    expect(m.overshoot({ s: 3, x: -400, y: -300 }, g)).toEqual(none);
    expect(m.overshoot({ s: 3, x: -100, y: -150 }, g)).toEqual(none); // exactly on the limits
    expect(m.overshoot({ s: 3, x: -1500, y: -850 }, g)).toEqual(none);
    // pulled up (y smaller) past the bottom limit, and left past the right limit
    expect(m.overshoot({ s: 3, x: -1560, y: -930 }, g)).toEqual({ left: 0, right: 60, top: 0, bottom: 80 });
    // pulled down past the top limit and right past the left limit
    expect(m.overshoot({ s: 3, x: -30, y: -90 }, g)).toEqual({ left: 70, right: 0, top: 60, bottom: 0 });
    // it agrees with the clamp: the view minus its overshoot is the clamped view
    const raw = { s: 3, x: -1620, y: -20 };
    const o = m.overshoot(raw, g);
    const c = m.clampView(raw, g);
    expect(raw.x + o.right - o.left).toBe(c.x);
    expect(raw.y + o.bottom - o.top).toBe(c.y);
    // a picture smaller than the screen has one limit, its centred place: any pull away from it counts
    expect(m.overshoot({ s: 1, x: 0, y: 0 }, g)).toEqual(none);
    expect(m.overshoot({ s: 1, x: -40, y: 25 }, g)).toEqual({ left: 0, right: 40, top: 25, bottom: 0 });
    // the input is left alone, and a scale outside the limits is brought back first (like the clamp does)
    const keep = { s: 3, x: -1600, y: -20 };
    m.overshoot(keep, g);
    expect(keep).toEqual({ s: 3, x: -1600, y: -20 });
    expect(m.overshoot({ s: 99, x: -100, y: -150 }, g).right).toBe(0);
  });

  it('maps a finger position back to the picture at 2.5x after a pan, and forward again', () => {
    const zoomed = m.clampView(m.zoomAt(fit, 2.5, 400, 250), g); // double-tap in the middle
    expect(zoomed.s).toBe(2.5);
    const panned = m.clampView({ ...zoomed, x: zoomed.x - 220, y: zoomed.y - 90 }, g);
    expect(panned.x).toBe(zoomed.x - 220);
    // the finger is 300 right of and 120 below the picture's corner
    const p = m.toPicture(panned, 300, 120);
    expect(p.x).toBeCloseTo((300 - panned.x) / 2.5, 9);
    expect(p.y).toBeCloseTo((120 - panned.y) / 2.5, 9);
    const back = m.toStage(panned, p.x, p.y);
    expect(back.x).toBeCloseTo(300, 9);
    expect(back.y).toBeCloseTo(120, 9);
    // the picture's own corner is under the finger when the finger is at the pan offset
    expect(m.toPicture(panned, panned.x, panned.y)).toEqual({ x: 0, y: 0 });
  });

  it('a pinch zooms around the fingers: the picture under the old midpoint ends up under the new one', () => {
    const a0 = { x: 300, y: 200 };
    const b0 = { x: 500, y: 200 };
    const spread = m.pinch(fit, a0, b0, { x: 200, y: 200 }, { x: 600, y: 200 }); // fingers twice as far apart, same midpoint
    expect(spread.s).toBe(2);
    expect(m.toPicture(spread, 400, 200)).toEqual({ x: 400, y: 200 });
    // both fingers slide 50 right without spreading: it drags, the scale stays
    const drag = m.pinch(spread, a0, b0, { x: 350, y: 200 }, { x: 550, y: 200 });
    expect(drag.s).toBe(2);
    expect(drag.x).toBeCloseTo(spread.x + 50, 9);
    // pinching past the limits stops at them
    expect(m.pinch(fit, a0, b0, { x: 0, y: 0 }, { x: 4000, y: 0 }).s).toBe(6);
    expect(m.pinch({ s: 2, x: 0, y: 0 }, a0, b0, { x: 400, y: 200 }, { x: 401, y: 200 }).s).toBe(1);
    // fingers on the same spot do not divide by zero
    expect(Number.isFinite(m.pinch(fit, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 9 }, { x: 9, y: 9 }).x)).toBe(true);
  });

  it('a wheel turn zooms smoothly: forward zooms in, back zooms out, lines and pages count as pixels, Ctrl (a trackpad pinch) pushes harder', () => {
    expect(m.wheelFactor(-100, 0, false, 800)).toBeCloseTo(Math.exp(0.15), 9);
    expect(m.wheelFactor(100, 0, false, 800)).toBeLessThan(1);
    expect(m.wheelFactor(0, 0, false, 800)).toBe(1);
    expect(m.wheelFactor(-3, 1, false, 800)).toBeCloseTo(Math.exp(48 * 0.0015), 9); // 3 lines = 48 px
    expect(m.wheelFactor(-1, 2, false, 800)).toBeCloseTo(m.wheelFactor(-120, 0, false, 800), 9); // a page is capped like a big flick
    expect(m.wheelFactor(-4, 0, true, 800)).toBeCloseTo(Math.exp(0.04), 9);
    expect(m.wheelFactor(-9000, 0, false, 800)).toBeCloseTo(m.wheelFactor(-120, 0, false, 800), 9);
  });

  it('double-tap goes to 2.5x from fit and back to fit from any zoom', () => {
    expect(m.doubleTarget(1)).toBe(2.5);
    expect(m.doubleTarget(1.02)).toBe(2.5);
    expect(m.doubleTarget(2.5)).toBe(1);
    expect(m.doubleTarget(6)).toBe(1);
  });

  it('is one self-contained function: its own text, run on its own, gives the same maths', () => {
    // this is exactly what the web page does with it
    const fromText = new Function('return ' + lightboxMathSource())() as ReturnType<typeof createLightboxMath>;
    expect(fromText.zoomAt(fit, 2.5, 400, 250)).toEqual(m.zoomAt(fit, 2.5, 400, 250));
    expect(fromText.clampView({ s: 3, x: 5000, y: 5000 }, g)).toEqual(m.clampView({ s: 3, x: 5000, y: 5000 }, g));
    expect(fromText.overshoot({ s: 3, x: -1560, y: -930 }, g)).toEqual(m.overshoot({ s: 3, x: -1560, y: -930 }, g));
    // plain old JavaScript only, like the rest of the page script
    const text = createLightboxMath.toString();
    expect(text).not.toMatch(/=>|\blet\b|\bconst\b|`|<\/script/i);
  });
});
