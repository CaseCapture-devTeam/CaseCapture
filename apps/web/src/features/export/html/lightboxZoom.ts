/**
 * The maths behind the web page's photo viewer (zoom with two fingers or the wheel, drag to move, double-tap).
 *
 * ONE source of truth: this function is written in the plain old JavaScript the page's script uses (var, function, no arrows),
 * the page injects its own text (`createLightboxMath.toString()`) and unit tests import it directly. So it must stay
 * self-contained: it may not use anything from outside its own body, and the page script must stay free of `let`/`const`/`=>`.
 *
 * Words used below:
 * - the "stage" is the picture as it sits on screen at fit size (width `w`, height `h`), the "view" is the whole lightbox
 *   (`vw` x `vh`), and `ox`/`oy` is where the top-left corner of the stage is inside the view.
 * - a zoom state is `{ s, x, y }`: the picture is drawn scaled by `s`, then moved by `(x, y)` from the stage's top-left corner
 *   (CSS `translate(x, y) scale(s)` with the origin at the corner). Positions "on the stage" are measured from that corner.
 */
export interface ZoomState {
  s: number;
  x: number;
  y: number;
}
export interface ZoomGeom {
  w: number;
  h: number;
  vw: number;
  vh: number;
  ox: number;
  oy: number;
}
export interface Pt {
  x: number;
  y: number;
}

/* eslint-disable no-var -- this text is copied into the web page, whose script is plain old JavaScript (no let/const): see the note above */
export function createLightboxMath() {
  var MIN_SCALE = 1;
  var MAX_SCALE = 6;
  var DOUBLE_SCALE = 2.5;

  /** Keeps the zoom between 1x (fit) and 6x; anything that is not a number counts as fit. */
  function clampScale(s: number): number {
    if (!(s > MIN_SCALE)) return MIN_SCALE;
    return s > MAX_SCALE ? MAX_SCALE : s;
  }

  /** Zooms to ns around the point (px, py) on the stage: that point of the picture stays exactly under the finger. */
  function zoomAt(st: ZoomState, ns: number, px: number, py: number): ZoomState {
    var s2 = clampScale(ns);
    var k = s2 / st.s;
    return { s: s2, x: px - (px - st.x) * k, y: py - (py - st.y) * k };
  }

  /**
   * One axis of "the picture may not be dragged out of view". A picture smaller than the view on this axis is centred;
   * a bigger one may move until its edge meets the edge of the view, no further.
   */
  function clampAxis(t: number, s: number, size: number, view: number, off: number): number {
    var big = size * s;
    if (big <= view) return (view - big) / 2 - off;
    var lo = view - off - big;
    var hi = -off;
    return t > hi ? hi : t < lo ? lo : t;
  }

  /**
   * How far a view that was NOT clamped (the finger keeps pulling) is beyond each limit, in px, never negative: "left" = the picture was dragged right past
   * its left limit, "right" = dragged left past its right limit, "top" = dragged down past its top limit, "bottom" = dragged up past its bottom limit.
   * A picture smaller than the view on an axis has one limit, its centred place, so any pull away from it counts. Pure: it never changes the view.
   */
  function overshoot(st: ZoomState, g: ZoomGeom): { left: number; right: number; top: number; bottom: number } {
    var s2 = clampScale(st.s);
    var bx = g.w * s2;
    var by = g.h * s2;
    var xhi = bx <= g.vw ? (g.vw - bx) / 2 - g.ox : -g.ox;
    var xlo = bx <= g.vw ? xhi : g.vw - g.ox - bx;
    var yhi = by <= g.vh ? (g.vh - by) / 2 - g.oy : -g.oy;
    var ylo = by <= g.vh ? yhi : g.vh - g.oy - by;
    return {
      left: st.x > xhi ? st.x - xhi : 0,
      right: st.x < xlo ? xlo - st.x : 0,
      top: st.y > yhi ? st.y - yhi : 0,
      bottom: st.y < ylo ? ylo - st.y : 0,
    };
  }

  /** The zoom state with its scale limited and its position clamped, so the picture can never leave the view. */
  function clampView(st: ZoomState, g: ZoomGeom): ZoomState {
    var s2 = clampScale(st.s);
    return { s: s2, x: clampAxis(st.x, s2, g.w, g.vw, g.ox), y: clampAxis(st.y, s2, g.h, g.vh, g.oy) };
  }

  /** A position on the stage (where the finger is) -> the matching position on the picture at its fit size. */
  function toPicture(st: ZoomState, lx: number, ly: number): Pt {
    return { x: (lx - st.x) / st.s, y: (ly - st.y) / st.s };
  }

  /** The other way round: a place on the picture -> where it is on the stage now. */
  function toStage(st: ZoomState, px: number, py: number): Pt {
    return { x: px * st.s + st.x, y: py * st.s + st.y };
  }

  /**
   * Two fingers moved from (a0, b0) to (a1, b1): the picture under the old midpoint ends up under the new midpoint, scaled by how
   * much the fingers spread. So pinching zooms around the fingers and moving both fingers together drags.
   */
  function pinch(st: ZoomState, a0: Pt, b0: Pt, a1: Pt, b1: Pt): ZoomState {
    var d0 = Math.sqrt((b0.x - a0.x) * (b0.x - a0.x) + (b0.y - a0.y) * (b0.y - a0.y)) || 1;
    var d1 = Math.sqrt((b1.x - a1.x) * (b1.x - a1.x) + (b1.y - a1.y) * (b1.y - a1.y)) || 1;
    var s2 = clampScale((st.s * d1) / d0);
    var p = toPicture(st, (a0.x + b0.x) / 2, (a0.y + b0.y) / 2);
    return { s: s2, x: (a1.x + b1.x) / 2 - p.x * s2, y: (a1.y + b1.y) / 2 - p.y * s2 };
  }

  /**
   * How much one wheel event zooms (a number to multiply the scale by). The wheel can report lines or pages instead of pixels
   * (mode 1 or 2); a trackpad pinch arrives as a wheel with Ctrl held and small numbers, so it gets a stronger push.
   */
  function wheelFactor(dy: number, mode: number, ctrl: boolean, page: number): number {
    var d = dy || 0;
    if (mode === 1) d = d * 16;
    else if (mode === 2) d = d * (page || 400);
    if (d > 120) d = 120;
    else if (d < -120) d = -120;
    return Math.exp(-d * (ctrl ? 0.01 : 0.0015));
  }

  /** Double-tap / double-click: back to fit when already zoomed in, otherwise in to 2.5x. */
  function doubleTarget(s: number): number {
    return s > 1.05 ? MIN_SCALE : DOUBLE_SCALE;
  }

  return {
    MIN_SCALE: MIN_SCALE,
    MAX_SCALE: MAX_SCALE,
    DOUBLE_SCALE: DOUBLE_SCALE,
    clampScale: clampScale,
    zoomAt: zoomAt,
    clampAxis: clampAxis,
    clampView: clampView,
    overshoot: overshoot,
    toPicture: toPicture,
    toStage: toStage,
    pinch: pinch,
    wheelFactor: wheelFactor,
    doubleTarget: doubleTarget,
  };
}

/** The same functions, ready to import by name (tests, and anything else in the app). */
export const lightboxMath = createLightboxMath();

/** The page injects this: `var LZ=(<this text>)();`. A plain function expression, no name needed. */
export const lightboxMathSource = (): string => '(' + createLightboxMath.toString() + ')()';
