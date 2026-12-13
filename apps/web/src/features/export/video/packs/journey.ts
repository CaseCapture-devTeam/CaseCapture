import { clamp01 } from '../ease';
import type { Rect } from '../fit';
import { hasContent } from '../timeline';
import type { Scene, StoryPhoto } from '../types';
import type { Draw, DrawKit, Pack, SceneKind } from './kit';

/**
 * THE JOURNEY MAP. The treatment is a road. A strip along the top of the film draws it: a station for every part of the story, a flag at the start, a check for each
 * visit, a star at the end, the before picture at the first station and the after picture at the last one. The camera travels along the road: at the start of every part it
 * glides to the next station, and the road behind it fills with the clinic's colour. Under the strip, the part itself is shown as a page, the same page the standard look
 * draws (so every picture is still fitted whole), a little smaller. Pure drawing on top of the standard scenes; the road leaves the film's right to left in Arabic.
 */

/** How far apart the stations are, in pixels, and the size of the strip, for each shape of film. */
export const ROAD = {
  tall: { gap: 300, strip: 232, thumb: 96, road: 158 },
  square: { gap: 270, strip: 176, thumb: 74, road: 122 },
  wide: { gap: 380, strip: 168, thumb: 70, road: 118 },
} as const;

/** The seconds the camera takes to glide from one station to the next. */
export const GLIDE = 0.9;

/** The station kind of a scene, for the picture on the road. */
export type Station = 'start' | 'flag' | 'dot' | 'visit' | 'star' | 'end';
export function stationOf(kind: SceneKind): Station {
  switch (kind) {
    case 'intro':
      return 'start';
    case 'problem':
      return 'flag';
    case 'steps':
      return 'visit';
    case 'after':
    case 'wipe':
      return 'star';
    case 'card':
      return 'end';
    default:
      return 'dot';
  }
}

export const journeyPack = (k: DrawKit): Pack => {
  const { W, H, rtl, M, E, col, sb } = k;
  const R = ROAD[M.orient];
  const stations = sb.scenes.map((s, index) => ({ s, index })).filter((x) => hasContent(x.s));
  const stationAt = new Map(stations.map((x, i) => [x.index, i] as const));
  const count = stations.length;
  const dir = rtl ? -1 : 1;
  const outer = k.mixHex(col.bg, '#9a8f6a', 0.2);
  const lineCol = k.mixHex(outer, col.ink, 0.12);

  // the first before picture and the first after picture of the film: they stand at the two ends of the road
  const firstPhoto = (kinds: SceneKind[]): { at: number; photo: StoryPhoto } | null => {
    for (const st of stations) {
      if (!kinds.includes(st.s.kind)) continue;
      const ph = st.s.kind === 'problem' || st.s.kind === 'after' ? st.s.photos.find((p) => p.on) : st.s.kind === 'wipe' ? (st.s.before.on ? st.s.before : null) : null;
      if (ph) return { at: stations.indexOf(st), photo: ph };
    }
    return null;
  };
  const beforeThumb = firstPhoto(['problem']);
  const afterThumb = (() => {
    const a = firstPhoto(['after']);
    if (a) return a;
    const w = stations.find((x) => x.s.kind === 'wipe');
    return w && w.s.kind === 'wipe' && w.s.after.on ? { at: stations.indexOf(w), photo: w.s.after } : null;
  })();

  const dots = k.sprite('journey-dot', 64, 64, (g) => {
    g.fillStyle = k.mixHex(outer, col.ink, 0.16);
    g.beginPath();
    g.arc(32, 32, 3.5, 0, Math.PI * 2);
    g.fill();
  });
  let pattern: CanvasPattern | null | undefined;

  const roadY = (wx: number): number => R.road + Math.sin(wx / (R.gap * 0.78)) * (M.orient === 'tall' ? 18 : 12);
  const stationPos = (i: number): number => i * R.gap;

  const strip = (index: number, u: number) => {
    const g = k.cx;
    // the paper, with a faint grid of dots that slides at half the camera's speed
    g.fillStyle = outer;
    g.fillRect(0, 0, W, H);
    const here = stationAt.get(index) ?? 0;
    const prev = Math.max(0, here - 1);
    const move = E.move(clamp01(u / GLIDE));
    const cam = stationPos(prev) + (stationPos(here) - stationPos(prev)) * move;
    if (pattern === undefined) {
      try {
        pattern = g.createPattern(dots as CanvasImageSource, 'repeat');
      } catch {
        pattern = null;
      }
    }
    if (pattern) {
      g.save();
      g.translate(-((cam * 0.5 * dir) % 64), 0);
      g.fillStyle = pattern;
      g.fillRect(-64, 0, W + 128, H);
      g.restore();
    }
    // the road
    const sx = (wx: number): number => W / 2 + dir * (wx - cam);
    const x0 = -40;
    const x1 = W + 40;
    const wxOf = (x: number): number => cam + dir * (x - W / 2);
    const path = (from: number, to: number) => {
      g.beginPath();
      const step = 28;
      for (let x = from; x <= to; x += step) {
        const y = roadY(wxOf(x));
        if (x === from) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.lineTo(to, roadY(wxOf(to)));
    };
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = lineCol;
    g.lineWidth = 22;
    path(x0, x1);
    g.stroke();
    g.strokeStyle = col.surface;
    g.lineWidth = 6;
    g.setLineDash([22, 18]);
    path(x0, x1);
    g.stroke();
    g.setLineDash([]);
    // the way already travelled fills with the clinic's colour, up to the camera
    g.strokeStyle = col.accent;
    g.lineWidth = 10;
    path(rtl ? W / 2 : x0, rtl ? x1 : W / 2);
    g.stroke();
    g.restore();

    // the stations
    for (let i = 0; i < count; i++) {
      const x = sx(stationPos(i));
      if (x < -R.thumb || x > W + R.thumb) continue;
      const y = roadY(stationPos(i));
      const kind = stationOf(stations[i]!.s.kind);
      const done = i < here || (i === here && move > 0.98);
      const current = i === here;
      const r = current ? 27 : 19;
      g.save();
      g.translate(x, y);
      if (current) {
        const pulse = 1 + 0.12 * Math.sin(u * 4);
        g.globalAlpha = 0.22;
        g.fillStyle = col.accent;
        g.beginPath();
        g.arc(0, 0, r * 1.7 * pulse, 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;
      }
      g.fillStyle = done || current ? col.accent : col.surface;
      g.strokeStyle = done || current ? col.accent : k.mixHex(outer, col.ink, 0.35);
      g.lineWidth = 5;
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.strokeStyle = done || current ? col.onAccent : k.mixHex(outer, col.ink, 0.45);
      g.fillStyle = g.strokeStyle;
      g.lineWidth = r * 0.2;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      if (kind === 'visit') {
        g.beginPath();
        g.moveTo(-r * 0.42, 0);
        g.lineTo(-r * 0.1, r * 0.34);
        g.lineTo(r * 0.45, -r * 0.3);
        g.stroke();
      } else if (kind === 'star' || kind === 'end') {
        g.beginPath();
        for (let p = 0; p < 10; p++) {
          const rad = p % 2 ? r * 0.28 : r * 0.62;
          const a = (Math.PI / 5) * p - Math.PI / 2;
          g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        g.closePath();
        g.fill();
      } else if (kind === 'flag' || kind === 'start') {
        g.beginPath();
        g.moveTo(-r * 0.3, r * 0.5);
        g.lineTo(-r * 0.3, -r * 0.5);
        g.lineTo(r * 0.5, -r * 0.2);
        g.lineTo(-r * 0.3, r * 0.05);
        g.stroke();
      } else {
        g.beginPath();
        g.arc(0, 0, r * 0.22, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    // the before picture stands at its station, the after picture at its own
    for (const th of [beforeThumb, afterThumb]) {
      if (!th) continue;
      const x = sx(stationPos(th.at));
      if (x < -R.thumb * 2 || x > W + R.thumb * 2) continue;
      const aspect = k.aspectOfPhoto(th.photo);
      const w = Math.min(R.thumb * 1.45, R.thumb * Math.max(0.7, aspect));
      const f: Rect = { x: x - w / 2, y: roadY(stationPos(th.at)) - 36 - R.thumb, w, h: R.thumb };
      const shown = E.seg(u, 0.1, 0.5);
      k.photoFrame(th.photo, f, { a: shown, s: 0.85 + 0.15 * shown, r: 16 });
    }

    // the traveller: a small tooth that rides the road at the middle of the strip
    if (k.toothPath) {
      const y = roadY(cam) - 46 - (R.thumb > 80 ? 4 : 0) + Math.sin(u * 3) * 3;
      g.save();
      g.translate(W / 2, y);
      g.scale(0.34, 0.34);
      g.translate(-50, -50);
      g.fillStyle = col.accent;
      g.strokeStyle = col.surface;
      g.lineWidth = 12;
      g.stroke(k.toothPath);
      g.fill(k.toothPath);
      g.restore();
    }
  };

  const page = (run: () => void, u: number) => {
    const g = k.cx;
    const top = R.strip + 14;
    const bottom = M.orient === 'tall' ? 42 : 28;
    const cs = Math.min(1, (H - top - bottom) / H);
    const cw = W * cs;
    const ch = H * cs;
    const kk = E.seg(u, 0, 0.5);
    const end = k.card((W - cw) / 2, top, cw, ch, { r: 30, a: kk, dy: (1 - kk) * 50 });
    g.save();
    k.rr(0, 0, cw, ch, 30);
    g.clip();
    g.scale(cs, cs);
    run();
    g.restore();
    end();
  };

  const wrap =
    <K extends SceneKind>(kind: K): Draw<K> =>
    (s, u, d) => {
      const index = sb.scenes.indexOf(s as Scene);
      strip(index, u);
      page(() => (k.base[kind] as (s: Extract<Scene, { kind: K }>, u: number, d: number) => void)(s, u, d), u);
    };

  return {
    scenes: {
      problem: wrap('problem'),
      findings: wrap('findings'),
      plan: wrap('plan'),
      steps: wrap('steps'),
      gallery: wrap('gallery'),
      after: wrap('after'),
      wipe: wrap('wipe'),
    },
  };
};
