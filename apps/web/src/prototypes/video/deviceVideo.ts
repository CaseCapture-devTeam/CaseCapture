/**
 * ROUND 26 PROTOTYPE (never merged): the case video made ON THE DEVICE, the way the app would do it on a dentist's phone:
 * a canvas animation (plain 2D drawing, no server), a soft synthesised music bed (Web Audio) and the browser's own MediaRecorder.
 * Nothing leaves the device. `makeDeviceVideo` returns the file and what it cost (milliseconds, frames, size, container).
 */
import { CLINIC, FADE, PICS, SCENES, SCENE_AT, TEXT, TOTAL, type PicKey, type SceneName } from './story';
import { drawPictures, type Pic } from './pictures';

const W = 1080;
const H = 1920;
const C = { ink: '#16191f', ink2: '#4a5361', accent: '#0780a6', navy: '#0b3c7d', soft: '#e4f3f8', bg: '#f4f6f8', line: '#cfd6df', ok: '#1a9a6c', white: '#ffffff' };
const FONT = 'Inter, "Segoe UI", system-ui, sans-serif';

type Ctx = CanvasRenderingContext2D;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x: number) => {
  const k = clamp01(x);
  return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
};
/** 0 to 1 between local seconds a and b, with an ease-out. */
const seg = (u: number, a: number, b: number) => easeOut((u - a) / (b - a));

type Bitmap = { cv: HTMLCanvasElement; w: number; h: number };
type Bitmaps = Record<PicKey, Bitmap>;

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** A picture in a rounded card (cover fit), optionally scaled around its centre. */
function photo(ctx: Ctx, bm: Bitmap, x: number, y: number, w: number, h: number, o: { a?: number; s?: number; r?: number } = {}) {
  const { a = 1, s = 1, r = 36 } = o;
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.scale(s, s);
  ctx.translate(-w / 2, -h / 2);
  ctx.shadowColor = 'rgba(16,24,40,0.22)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 14;
  rr(ctx, 0, 0, w, h, r);
  ctx.fillStyle = C.white;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  rr(ctx, 0, 0, w, h, r);
  ctx.clip();
  const k = Math.max(w / bm.w, h / bm.h);
  const dw = bm.w * k;
  const dh = bm.h * k;
  ctx.drawImage(bm.cv, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
}

function wrap(ctx: Ctx, str: string, maxW: number): string[] {
  const words = str.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

function text(ctx: Ctx, s: string, x: number, y: number, o: { size: number; weight?: number; color?: string; align?: CanvasTextAlign; a?: number; dy?: number }) {
  ctx.save();
  ctx.globalAlpha *= o.a ?? 1;
  ctx.font = `${o.weight ?? 600} ${o.size}px ${FONT}`;
  ctx.fillStyle = o.color ?? C.ink;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y + (o.dy ?? 0));
  ctx.restore();
}

function para(ctx: Ctx, s: string, x: number, y: number, maxW: number, o: { size: number; weight?: number; color?: string; lh: number; a?: number; dy?: number }) {
  ctx.save();
  ctx.font = `${o.weight ?? 500} ${o.size}px ${FONT}`;
  const lines = wrap(ctx, s, maxW);
  ctx.restore();
  lines.forEach((l, i) => text(ctx, l, x, y + i * o.lh, o));
  return lines.length * o.lh;
}

function pill(ctx: Ctx, label: string, x: number, y: number, o: { bg: string; fg: string; size?: number; a?: number }) {
  const size = o.size ?? 38;
  ctx.save();
  ctx.globalAlpha *= o.a ?? 1;
  ctx.font = `700 ${size}px ${FONT}`;
  const w = ctx.measureText(label).width + size * 1.4;
  const h = size * 1.9;
  rr(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = o.bg;
  ctx.fill();
  ctx.fillStyle = o.fg;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + size * 0.7, y + h / 2 + 2);
  ctx.restore();
  return w;
}

function pillWidth(ctx: Ctx, label: string, size: number) {
  ctx.save();
  ctx.font = `700 ${size}px ${FONT}`;
  const w = ctx.measureText(label).width + size * 1.4;
  ctx.restore();
  return w;
}

function check(ctx: Ctx, cx: number, cy: number, r: number, a = 1, s = 1) {
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = C.ok;
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = r * 0.22;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-r * 0.42, r * 0.02);
  ctx.lineTo(-r * 0.1, r * 0.34);
  ctx.lineTo(r * 0.45, -r * 0.3);
  ctx.stroke();
  ctx.restore();
}

const TOOTH = new Path2D('M30 18 C42 10 50 18 50 18 C50 18 58 10 70 18 C84 28 78 52 72 66 C68 80 64 88 58 88 C52 88 52 66 50 66 C48 66 48 88 42 88 C36 88 32 80 28 66 C22 52 16 28 30 18 Z');

/** The made-up clinic logo: a tooth on a rounded square. */
function logo(ctx: Ctx, cx: number, cy: number, size: number, a = 1, s = 1) {
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.shadowColor = 'rgba(0,0,0,0.25)';
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 18;
  rr(ctx, -size / 2, -size / 2, size, size, size * 0.26);
  ctx.fillStyle = C.white;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.scale(size / 130, size / 130);
  ctx.translate(-50, -50);
  ctx.fillStyle = C.accent;
  ctx.fill(TOOTH);
  ctx.restore();
}

function gradientBg(ctx: Ctx, u: number) {
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b3c7d');
  g.addColorStop(1, '#0780a6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.arc(W - 60 + u * 6, 260, 380, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(120 - u * 6, H - 220, 460, 0, Math.PI * 2);
  ctx.fill();
}

function lightBg(ctx: Ctx) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.soft;
  ctx.fillRect(0, 0, W, 8);
}

function heading(ctx: Ctx, label: string, u: number, y = 250) {
  const k = seg(u, 0, 0.5);
  text(ctx, label, 90, y, { size: 92, weight: 800, a: k, dy: (1 - k) * 36 });
  ctx.save();
  ctx.fillStyle = C.accent;
  rr(ctx, 90, y + 28, 150 * k, 10, 5);
  ctx.fill();
  ctx.restore();
}

function cardBox(ctx: Ctx, x: number, y: number, w: number, h: number, a: number) {
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.shadowColor = 'rgba(16,24,40,0.12)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 10;
  rr(ctx, x, y, w, h, 36);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
}

/* ---------------------------------------------------------------- scenes ---------------------------------------------------------------- */
const SCENE_DRAW: Record<SceneName, (ctx: Ctx, u: number, d: number, bm: Bitmaps) => void> = {
  intro(ctx, u) {
    gradientBg(ctx, u);
    logo(ctx, W / 2, 700, 280, seg(u, 0.1, 0.6), 0.6 + 0.4 * seg(u, 0.1, 0.8));
    text(ctx, CLINIC.name, W / 2, 1000, { size: 84, weight: 800, color: '#fff', align: 'center', a: seg(u, 0.5, 1.1), dy: 30 * (1 - seg(u, 0.5, 1.1)) });
    text(ctx, CLINIC.doctor, W / 2, 1085, { size: 48, weight: 600, color: 'rgba(255,255,255,0.88)', align: 'center', a: seg(u, 0.75, 1.3), dy: 30 * (1 - seg(u, 0.75, 1.3)) });
    const label = `${TEXT.caseType}  ·  ${TEXT.tagline}`;
    pill(ctx, label, W / 2 - pillWidth(ctx, label, 40) / 2, 1190, { bg: 'rgba(255,255,255,0.16)', fg: '#fff', size: 40, a: seg(u, 1.0, 1.6) });
  },
  problem(ctx, u, _d, bm) {
    lightBg(ctx);
    heading(ctx, TEXT.problemTitle, u);
    para(ctx, TEXT.problemBody, 90, 380, 900, { size: 52, weight: 500, color: C.ink2, lh: 70, a: seg(u, 0.3, 0.9), dy: 24 * (1 - seg(u, 0.3, 0.9)) });
    const a1 = seg(u, 0.7, 1.3);
    photo(ctx, bm.smileBefore, 90, 620, 900, 640, { a: a1, s: 0.94 + 0.06 * a1 });
    const a2 = seg(u, 1.0, 1.6);
    photo(ctx, bm.retractedBefore, 90, 1300, 900, 420, { a: a2, s: 0.94 + 0.06 * a2 });
    pill(ctx, TEXT.before, 130, 660, { bg: C.navy, fg: '#fff', size: 36, a: a1 });
  },
  findings(ctx, u) {
    lightBg(ctx);
    heading(ctx, TEXT.findingsTitle, u);
    TEXT.findings.forEach((f, i) => {
      const k = seg(u, 0.4 + i * 0.5, 0.95 + i * 0.5);
      const y = 500 + i * 410;
      const dx = (1 - k) * 80;
      cardBox(ctx, 90 + dx, y, 900, 340, k);
      ctx.save();
      ctx.translate(dx, 0);
      ctx.globalAlpha *= k;
      ctx.beginPath();
      ctx.arc(200, y + 170, 62, 0, Math.PI * 2);
      ctx.fillStyle = C.soft;
      ctx.fill();
      text(ctx, String(i + 1), 200, y + 190, { size: 62, weight: 800, color: C.accent, align: 'center' });
      para(ctx, f, 310, y + 145, 640, { size: 56, weight: 700, lh: 72 });
      ctx.restore();
    });
  },
  plan(ctx, u) {
    lightBg(ctx);
    heading(ctx, TEXT.planTitle, u);
    TEXT.plan.forEach(([n, name, sub], i) => {
      const k = seg(u, 0.4 + i * 0.4, 0.95 + i * 0.4);
      const y = 500 + i * 410;
      const dy = (1 - k) * 50;
      cardBox(ctx, 90, y + dy, 900, 340, k);
      ctx.save();
      ctx.translate(0, dy);
      ctx.globalAlpha *= k;
      rr(ctx, 130, y + 85, 130, 130, 34);
      ctx.fillStyle = C.accent;
      ctx.fill();
      text(ctx, n ?? '', 195, y + 175, { size: 74, weight: 800, color: '#fff', align: 'center' });
      text(ctx, name ?? '', 300, y + 150, { size: 62, weight: 800 });
      para(ctx, sub ?? '', 300, y + 225, 640, { size: 44, weight: 500, color: C.ink2, lh: 56 });
      ctx.restore();
    });
  },
  steps(ctx, u, _d, bm) {
    lightBg(ctx);
    heading(ctx, TEXT.stepsTitle, u);
    const pics: PicKey[] = ['profile', 'shade', 'mockup'];
    TEXT.steps.forEach(([date, name], i) => {
      const k = seg(u, 0.35 + i * 0.5, 0.95 + i * 0.5);
      const y = 420 + i * 450;
      const dy = (1 - k) * 50;
      cardBox(ctx, 90, y + dy, 900, 400, k);
      ctx.save();
      ctx.translate(0, dy);
      ctx.globalAlpha *= k;
      pill(ctx, date ?? '', 130, y + 40, { bg: C.soft, fg: C.accent, size: 38 });
      para(ctx, name ?? '', 130, y + 200, 360, { size: 48, weight: 800, lh: 60 });
      check(ctx, 170, y + 335, 34, 1, 0.4 + 0.6 * seg(u, 0.7 + i * 0.5, 1.1 + i * 0.5));
      text(ctx, 'Done', 225, y + 350, { size: 38, weight: 700, color: C.ok });
      photo(ctx, bm[pics[i]!], 520, y + 30, 440, 340, { r: 28 });
      ctx.restore();
    });
  },
  after(ctx, u, _d, bm) {
    lightBg(ctx);
    heading(ctx, TEXT.afterTitle, u);
    const a1 = seg(u, 0.35, 0.95);
    photo(ctx, bm.smileAfter, 90, 440, 900, 760, { a: a1, s: 0.94 + 0.06 * a1 });
    const a2 = seg(u, 0.6, 1.2);
    photo(ctx, bm.retractedAfter, 90, 1260, 900, 460, { a: a2, s: 0.94 + 0.06 * a2 });
    pill(ctx, TEXT.after, 130, 480, { bg: C.ok, fg: '#fff', size: 36, a: a1 });
  },
  wipe(ctx, u, d, bm) {
    lightBg(ctx);
    heading(ctx, TEXT.wipeTitle, u);
    const x = 90;
    const y = 500;
    const w = 900;
    const h = 820;
    const k = easeInOut((u - 0.5) / (d - 1.2));
    const cut = x + w * k;
    cardBox(ctx, x, y, w, h, 1);
    ctx.save();
    rr(ctx, x, y, w, h, 40);
    ctx.clip();
    const cover = (bmp: Bitmap) => {
      const s = Math.max(w / bmp.w, h / bmp.h);
      ctx.drawImage(bmp.cv, x + (w - bmp.w * s) / 2, y + (h - bmp.h * s) / 2, bmp.w * s, bmp.h * s);
    };
    cover(bm.smileBefore);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, cut - x, h);
    ctx.clip();
    cover(bm.smileAfter);
    ctx.restore();
    ctx.fillStyle = '#fff';
    ctx.fillRect(cut - 4, y, 8, h);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cut, y + h / 2, 38, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = 20;
    ctx.fill();
    ctx.restore();
    pill(ctx, TEXT.after, x + 30, y + 30, { bg: C.ok, fg: '#fff', size: 34, a: clamp01((k - 0.12) * 6) });
    pill(ctx, TEXT.before, x + w - 230, y + 30, { bg: C.navy, fg: '#fff', size: 34, a: clamp01((0.9 - k) * 6) });
    text(ctx, TEXT.wipeCaption, W / 2, 1520, { size: 64, weight: 800, align: 'center', a: seg(u, 1.4, 2.0) });
    text(ctx, `${TEXT.caseType}  ·  29 Aug to 8 Oct`, W / 2, 1600, { size: 42, weight: 500, color: C.ink2, align: 'center', a: seg(u, 1.6, 2.2) });
  },
  card(ctx, u) {
    gradientBg(ctx, u);
    logo(ctx, W / 2, 560, 220, seg(u, 0, 0.5), 0.7 + 0.3 * seg(u, 0, 0.6));
    text(ctx, CLINIC.name, W / 2, 820, { size: 78, weight: 800, color: '#fff', align: 'center', a: seg(u, 0.3, 0.8) });
    text(ctx, CLINIC.doctor, W / 2, 905, { size: 48, weight: 600, color: 'rgba(255,255,255,0.9)', align: 'center', a: seg(u, 0.45, 0.95) });
    text(ctx, CLINIC.speciality, W / 2, 975, { size: 38, weight: 500, color: 'rgba(255,255,255,0.78)', align: 'center', a: seg(u, 0.5, 1.0) });
    const a = seg(u, 0.7, 1.2);
    ctx.save();
    ctx.globalAlpha *= a;
    rr(ctx, 150, 1090, 780, 330, 40);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.restore();
    text(ctx, CLINIC.phone, W / 2, 1210, { size: 56, weight: 800, color: '#fff', align: 'center', a });
    text(ctx, CLINIC.place, W / 2, 1290, { size: 42, weight: 500, color: 'rgba(255,255,255,0.88)', align: 'center', a });
    text(ctx, CLINIC.web, W / 2, 1360, { size: 42, weight: 500, color: 'rgba(255,255,255,0.88)', align: 'center', a });
    pill(ctx, TEXT.cardCta, W / 2 - pillWidth(ctx, TEXT.cardCta, 44) / 2, 1490, { bg: '#fff', fg: C.navy, size: 44, a: seg(u, 1.0, 1.5) });
    text(ctx, TEXT.madeWith, W / 2, 1745, { size: 36, weight: 600, color: 'rgba(255,255,255,0.8)', align: 'center', a: seg(u, 1.3, 1.9) });
  },
};

/** Draw the whole video at second `t` (scenes cross-fade over FADE seconds). */
function drawFrame(ctx: Ctx, t: number, bm: Bitmaps) {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  for (const name of SCENES) {
    const [a, b] = SCENE_AT[name];
    if (t < a || t > b + FADE) continue;
    const u = t - a;
    const fadeIn = a === 0 ? 1 : clamp01(u / FADE);
    const fadeOut = name === 'card' ? 1 : clamp01((b + FADE - t) / FADE);
    ctx.save();
    ctx.globalAlpha = Math.min(fadeIn, fadeOut);
    SCENE_DRAW[name](ctx, u, b - a, bm);
    ctx.restore();
  }
}

/* ---------------------------------------------------------------- music ---------------------------------------------------------------- */
/** A soft synthesised pad (two slow chords), as a stream the recorder can take. No audio file is used. */
function makeMusic(): { stream: MediaStream; start: () => void; stop: () => void } {
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  const master = ac.createGain();
  master.gain.value = 0;
  master.connect(dest);
  const chords = [
    [220, 261.63, 329.63, 392],
    [174.61, 220, 261.63, 329.63],
  ];
  const oscs: OscillatorNode[] = [];
  chords[0]!.forEach((f, i) => {
    for (const type of ['sine', 'triangle'] as const) {
      const det = type === 'triangle' ? 1.003 : 1;
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = f * det;
      const g = ac.createGain();
      g.gain.value = type === 'sine' ? 0.1 : 0.03;
      o.connect(g);
      g.connect(master);
      oscs.push(o);
      o.frequency.setValueAtTime(chords[1]![i]! * det, ac.currentTime + 11.2);
    }
  });
  return {
    stream: dest.stream,
    start() {
      void ac.resume();
      const now = ac.currentTime;
      master.gain.setValueAtTime(0, now);
      master.gain.linearRampToValueAtTime(0.8, now + 2);
      master.gain.setValueAtTime(0.8, now + TOTAL - 2);
      master.gain.linearRampToValueAtTime(0, now + TOTAL);
      oscs.forEach((o) => o.start());
    },
    stop() {
      oscs.forEach((o) => o.stop());
      void ac.close();
    },
  };
}

/* ---------------------------------------------------------------- recorder ---------------------------------------------------------------- */
const MIMES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export const supportedMimes = () => MIMES.map((m) => ({ mime: m, ok: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m) }));

async function toBitmap(pic: Pic, width: number): Promise<Bitmap> {
  const img = new Image();
  img.src = pic.url;
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = Math.round((width * pic.h) / pic.w);
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  return { cv, w: cv.width, h: cv.height };
}

async function bitmaps(): Promise<Bitmaps> {
  await document.fonts.load(`800 48px ${FONT}`);
  await document.fonts.load(`500 48px ${FONT}`);
  const pics = drawPictures();
  const bm = {} as Bitmaps;
  for (const key of Object.keys(PICS) as PicKey[]) bm[key] = await toBitmap(pics[key], 900);
  return bm;
}

export interface DeviceResult {
  blob: Blob;
  mime: string;
  pictureMs: number;
  recordMs: number;
  totalMs: number;
  framesDrawn: number;
  framesExpected: number;
  meanDrawMs: number;
  maxDrawMs: number;
  bytes: number;
  size: [number, number];
}

export async function makeDeviceVideo(o: { width?: number; fps?: number; bitrate?: number; canvasOut?: HTMLCanvasElement } = {}): Promise<DeviceResult> {
  const width = o.width ?? 720;
  const height = Math.round((width * H) / W);
  const fps = o.fps ?? 30;
  const t0 = performance.now();
  const bm = await bitmaps();
  const tPics = performance.now();

  const canvas = o.canvasOut ?? document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const k = width / W;
  const music = makeMusic();
  const stream = canvas.captureStream(fps);
  music.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: o.bitrate ?? 3_500_000, audioBitsPerSecond: 96_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((r) => {
    rec.onstop = () => r();
  });

  let drawn = 0;
  let sum = 0;
  let max = 0;
  await new Promise<void>((resolve) => {
    let start = 0;
    const tick = (now: number) => {
      if (!start) {
        start = now;
        rec.start(1000);
        music.start();
      }
      const t = (now - start) / 1000;
      const d0 = performance.now();
      ctx.setTransform(k, 0, 0, k, 0, 0);
      drawFrame(ctx, Math.min(t, TOTAL), bm);
      const dd = performance.now() - d0;
      sum += dd;
      max = Math.max(max, dd);
      drawn++;
      if (t >= TOTAL) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  await stopped;
  music.stop();
  const tEnd = performance.now();
  const blob = new Blob(chunks, { type: rec.mimeType || mime });
  return {
    blob,
    mime: rec.mimeType || mime,
    pictureMs: Math.round(tPics - t0),
    recordMs: Math.round(tEnd - tPics),
    totalMs: Math.round(tEnd - t0),
    framesDrawn: drawn,
    framesExpected: Math.round(TOTAL * fps),
    meanDrawMs: +(sum / drawn).toFixed(2),
    maxDrawMs: +max.toFixed(1),
    bytes: blob.size,
    size: [width, height],
  };
}

/** Draw ONE frame to a canvas (for the frame strip). */
export async function frameAt(t: number, width = 720): Promise<HTMLCanvasElement> {
  const bm = await bitmaps();
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = Math.round((width * H) / W);
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(width / W, 0, 0, width / W, 0, 0);
  drawFrame(ctx, t, bm);
  return cv;
}
