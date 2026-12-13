import { bracketPath, groupRuns, mouthLayout, mouthNumberAt, outlineOf, toothFootprint, type MouthMapLayout } from '@/features/specialties/widgets/teeth/mouthMap';
import { quadrantOf, toothGlyph } from '@/features/specialties/widgets/teeth/numbering';
import type { OccPrim } from '@/features/specialties/widgets/teeth/occlusalArt';
import type { Rect } from './fit';
import type { StoryChart } from './types';

/**
 * THE MOUTH CHART ON THE CANVAS. The tooth chapters of the "whole story" film draw the same mouth the Diagnose and Plan pages draw (both arches, the numbers, the marks of the findings), but
 * from pure geometry: the crowns are `Path2D`s of the very same outlines (`outlineOf`), placed with the very same layout (`mouthLayout`), and the marks are the very same drawing data
 * (`occlusalPrims`) that the editor's chart and the printed chart read. The screen chart's SVG cannot be used here (it takes its colours from the page's style sheet), so this walks the data
 * itself, in print colours.
 *
 * Everything is a pure function of the chart, the moment `u` in the scene and the area it is drawn in, so a frame is the same however it was reached. The camera starts on the whole mouth,
 * holds a moment, glides to the tooth (or the group) and then keeps a very slow push-in. The chart is never mirrored for Arabic: the patient's right is on the viewer's left in both languages.
 * Without `Path2D` (a test environment) nothing is drawn and nothing throws.
 */

type Ctx = CanvasRenderingContext2D;

export interface MouthPalette {
  /** The panel behind the mouth. */
  panel: string;
  crown: string;
  crownStroke: string;
  number: string;
  numberFocus: string;
  /** The page colour, for cut-outs. */
  paper: string;
}

/** The chart is always drawn on a light panel in print colours, whatever look the film has: its marks are the printed chart's marks. */
export const MOUTH_PALETTE: MouthPalette = { panel: '#EEF2F6', crown: '#FFFFFF', crownStroke: '#7B8794', number: '#52606D', numberFocus: '#102A43', paper: '#FFFFFF' };

export interface Camera {
  /** The point of the chart (in chart units) at the middle of the area. */
  x: number;
  y: number;
  zoom: number;
}

/** When the camera moves, in seconds of the scene: it waits on the whole mouth, glides, then settles. */
export const CAMERA_WAIT = 0.4;
export const CAMERA_MOVE = 1.4;
/** The zoom of a single tooth, and the most a group of teeth is zoomed to (a group is fitted to the area, never beyond this). */
export const TOOTH_ZOOM = 3;
export const GROUP_ZOOM_MAX = 2.4;

const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** The scale from chart units to film pixels with the whole mouth in the area (a little room round it). */
export function baseScale(chart: Pick<StoryChart, 'dentition'>, area: Rect): number {
  const lay = mouthLayout(chart.dentition);
  return Math.min(area.w / lay.w, area.h / lay.h) * 0.94;
}

/** The box (in chart units) that holds these teeth, with their crowns; null when none of them is on the chart. */
export function boxOf(chart: Pick<StoryChart, 'dentition'>, fdis: readonly string[]): { x: number; y: number; w: number; h: number } | null {
  const lay = mouthLayout(chart.dentition);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const f of fdis) {
    const t = lay.teeth[f];
    if (!t) continue;
    const r = Math.max(toothFootprint(f).w, toothFootprint(f).h) / 2;
    x0 = Math.min(x0, t.x - r);
    y0 = Math.min(y0, t.y - r);
    x1 = Math.max(x1, t.x + r);
    y1 = Math.max(y1, t.y + r);
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** The camera at second `u` of the scene looking at these teeth: the whole mouth first, then the teeth, with a very slow push-in at the end. */
export function cameraAt(chart: Pick<StoryChart, 'dentition'>, fdis: readonly string[], u: number, area: Rect): Camera {
  const lay = mouthLayout(chart.dentition);
  const home: Camera = { x: lay.w / 2, y: lay.h / 2, zoom: 1 };
  const box = boxOf(chart, fdis);
  if (!box) return home;
  const s0 = baseScale(chart, area);
  const fit = Math.min((0.62 * area.w) / (box.w * s0), (0.62 * area.h) / (box.h * s0));
  const zoom = fdis.length === 1 ? TOOTH_ZOOM : Math.max(1, Math.min(GROUP_ZOOM_MAX, fit));
  const k = smooth((u - CAMERA_WAIT) / CAMERA_MOVE);
  const settle = Math.min(1, Math.max(0, (u - CAMERA_WAIT - CAMERA_MOVE) / 6));
  const target: Camera = { x: box.x + box.w / 2, y: box.y + box.h / 2, zoom: zoom * (1 + 0.04 * settle) };
  return { x: home.x + (target.x - home.x) * k, y: home.y + (target.y - home.y) * k, zoom: home.zoom + (target.zoom - home.zoom) * k };
}

/** Where a point of the chart is on the film. */
export function toFilm(cam: Camera, area: Rect, chart: Pick<StoryChart, 'dentition'>, x: number, y: number): { x: number; y: number } {
  const k = baseScale(chart, area) * cam.zoom;
  return { x: area.x + area.w / 2 + (x - cam.x) * k, y: area.y + area.h / 2 + (y - cam.y) * k };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------------------------------------------------------------

const paths = new Map<string, Path2D>();
/** A path from its SVG text, made once. */
function pathOf(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

const scaleDash = (dash: string, k: number): number[] => dash.split(' ').map((n) => Math.round((Number(n) / k) * 100) / 100);

export interface MouthDrawOptions {
  chart: Pick<StoryChart, 'dentition' | 'system' | 'marks'>;
  /** The card the chart is drawn in (film pixels). The caller clips to it. */
  area: Rect;
  camera: Camera;
  /** The teeth that glow and the colour they glow in. */
  highlight: { fdis: readonly string[]; color: string };
  /** How strong the glow is, 0 to 1 (it breathes). */
  glow: number;
  /** A soft round picture of a colour, from the renderer's sprite cache. */
  glowSprite: (color: string) => CanvasImageSource;
  palette?: MouthPalette;
  fontFamily: string;
}

/** Draw the mouth. Returns false (and draws nothing) when there is no `Path2D` to draw with. */
export function drawMouth(g: Ctx, o: MouthDrawOptions): boolean {
  if (typeof Path2D === 'undefined') return false;
  const pal = o.palette ?? MOUTH_PALETTE;
  const { dentition, system, marks } = o.chart;
  const lay: MouthMapLayout = mouthLayout(dentition);
  const k = baseScale(o.chart, o.area) * o.camera.zoom;
  const lit = new Set(o.highlight.fdis);

  g.save();
  g.fillStyle = pal.panel;
  g.fillRect(o.area.x, o.area.y, o.area.w, o.area.h);
  g.translate(o.area.x + o.area.w / 2, o.area.y + o.area.h / 2);
  g.scale(k, k);
  g.translate(-o.camera.x, -o.camera.y);

  // a band behind a group of teeth
  if (o.highlight.fdis.length > 1) {
    g.save();
    for (const run of groupRuns(dentition, o.highlight.fdis)) {
      g.beginPath();
      run.band.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)));
      g.closePath();
      g.globalAlpha = 0.2;
      g.fillStyle = o.highlight.color;
      g.fill();
      g.globalAlpha = 0.9;
      g.strokeStyle = o.highlight.color;
      g.lineWidth = 1.6;
      g.lineJoin = 'round';
      g.stroke();
    }
    g.restore();
  }

  // the glow under the teeth that are looked at
  if (o.glow > 0) {
    const sprite = o.glowSprite(o.highlight.color);
    g.save();
    g.globalAlpha = Math.min(1, o.glow);
    for (const f of o.highlight.fdis) {
      const t = lay.teeth[f];
      if (!t) continue;
      const r = Math.max(toothFootprint(f).w, toothFootprint(f).h) * 1.35;
      g.drawImage(sprite, t.x - r, t.y - r, r * 2, r * 2);
    }
    g.restore();
  }

  // the crowns, the marks of the findings and the numbers; the teeth that are looked at come last
  const order = Object.keys(lay.teeth).sort((a, b) => Number(lit.has(a)) - Number(lit.has(b)));
  for (const fdi of order) {
    const t = lay.teeth[fdi]!;
    const out: 1 | -1 = t.arch === 'lower' ? 1 : -1;
    const prims = marks[fdi] ?? [];
    const on = lit.has(fdi);
    const hold = prims.length > 0;
    // the tooth's own outline, without the small cross a plain molar has when there is nothing on it
    const crown = pathOf(outlineOf(fdi, out, !hold));
    g.save();
    g.translate(t.x, t.y);
    g.rotate((t.angle * Math.PI) / 180);
    if (!prims.some((p) => p.t === 'outline' && p.replace)) {
      g.fillStyle = on ? `${o.highlight.color}33` : pal.crown;
      g.fill(crown);
      g.lineJoin = 'round';
      g.strokeStyle = on ? o.highlight.color : pal.crownStroke;
      g.lineWidth = on ? 2.4 : hold ? 1.7 : 1.3;
      g.stroke(crown);
    }
    g.restore();
    for (const p of prims) drawPrim(g, fdi, t, out, p);
    // the number, outside the arch
    if (t.ring === 1 && !on && !hold) continue;
    const n = mouthNumberAt(dentition, fdi);
    const size = on ? 13 : hold ? 11.5 : 10;
    const ny = n.y + size * 0.35;
    g.save();
    g.fillStyle = on ? pal.numberFocus : pal.number;
    g.font = `${on || hold ? 700 : 600} ${size}px ${o.fontFamily}`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.direction = 'ltr';
    if (system === 'Palmer') {
      g.strokeStyle = pal.number;
      g.lineWidth = 1.3;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.stroke(pathOf(bracketPath(quadrantOf(fdi), n.x, ny)));
    }
    g.fillText(toothGlyph(fdi, system), n.x, ny);
    g.restore();
  }
  g.restore();
  return true;
}

/** One mark of a tooth, placed the way the editor's chart places it: the shapes follow the tooth (turned with the arch), the letters stay upright. */
function drawPrim(g: Ctx, fdi: string, at: { x: number; y: number; angle: number }, out: 1 | -1, p: OccPrim): void {
  const a = (at.angle * Math.PI) / 180;
  if (p.t === 'text' || p.t === 'badge') {
    const sy = p.y * out;
    const x = at.x + p.x * Math.cos(a) - sy * Math.sin(a);
    const y = at.y + p.x * Math.sin(a) + sy * Math.cos(a);
    g.save();
    g.translate(x, y);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.direction = 'ltr';
    if (p.t === 'badge') {
      g.fillStyle = p.fill;
      g.beginPath();
      g.roundRect(-p.w / 2, -p.h / 2, p.w, p.h, p.h / 2);
      g.fill();
      g.fillStyle = p.ink;
      g.font = `700 ${p.size}px sans-serif`;
      g.fillText(p.text, 0, p.size * 0.36);
    } else {
      g.fillStyle = p.fill;
      g.font = `700 ${p.size}px sans-serif`;
      g.fillText(p.text, 0, p.size * 0.36);
    }
    g.restore();
    return;
  }
  const scale = p.t === 'outline' ? p.scale : 1;
  g.save();
  g.translate(at.x, at.y);
  g.rotate(a);
  if (p.t === 'outline') g.scale(scale, scale);
  else g.scale(1, out);
  g.globalAlpha *= p.op ?? 1;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = p.sw !== undefined ? p.sw / scale : 1;
  g.setLineDash(p.dash ? scaleDash(p.dash, scale) : []);
  const fill = p.fill;
  const stroke = p.stroke;
  if (p.t === 'outline') {
    const d = pathOf(outlineOf(fdi, out, false));
    if (fill) {
      g.fillStyle = fill;
      g.fill(d);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.stroke(d);
    }
  } else if (p.t === 'path') {
    const d = pathOf(p.d);
    if (fill) {
      g.fillStyle = fill;
      g.fill(d);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.stroke(d);
    }
  } else if (p.t === 'circle') {
    g.beginPath();
    g.arc(p.cx, p.cy, p.r, 0, Math.PI * 2);
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.stroke();
    }
  } else {
    g.beginPath();
    g.roundRect(p.x, p.y, p.w, p.h, p.rx ?? 0);
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.stroke();
    }
  }
  g.restore();
}
