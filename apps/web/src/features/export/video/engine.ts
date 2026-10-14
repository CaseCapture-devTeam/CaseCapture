import { clamp01 } from './ease';
import { createRenderer, FONT_AR, FONT_SANS, FONT_SERIF, type Assets, type Bitmap, type RendererDeps } from './draw';
import { makeMusic, type Music } from './music';
import { AUDIO_BITRATE, FPS, pickMime, videoBitrate } from './record';
import type { Storyboard } from './types';

/**
 * THE ENGINE: makes the film on the device. It loads the pictures (scaled down once), draws the storyboard on a canvas in real time, records the canvas and the
 * synthesised music with the browser's MediaRecorder, and hands back the file. Nothing is sent anywhere. It is loaded only when a video is made (`import()`), so the app's
 * first load does not carry it.
 *
 * It never blocks the page (every frame is its own animation tick), reports honest progress (the film is recorded in real time, so the time left is the film's own),
 * can be cancelled, and pauses itself, with the sound and the recorder, when the screen is hidden (the browser stops drawing then): it picks up where it was when the
 * dentist comes back.
 */

export type VideoPhase = 'prepare' | 'record' | 'finish';

export interface VideoProgress {
  phase: VideoPhase;
  /** 0..1 over the whole job (preparing counts for the first tenth). */
  fraction: number;
  /** Seconds still to go while recording; null while preparing. */
  secondsLeft: number | null;
  /** The screen is hidden: the film waits for the dentist to come back. */
  paused: boolean;
}

export interface VideoResult {
  blob: Blob;
  /** What the browser really recorded (`video/mp4;codecs=...`). */
  mime: string;
  container: 'mp4' | 'webm';
  width: number;
  height: number;
  /** Length of the film in seconds. */
  seconds: number;
  bytes: number;
  /** What it took, in milliseconds. */
  prepareMs: number;
  recordMs: number;
  totalMs: number;
  framesDrawn: number;
  /** The slowest frame to draw, in milliseconds. */
  maxDrawMs: number;
  /** The music is in the file. */
  music: boolean;
}

export type VideoErrorCode = 'unsupported' | 'cancelled' | 'recorder_failed' | 'picture_failed';

export class VideoError extends Error {
  constructor(readonly code: VideoErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'VideoError';
  }
}

export interface VideoRequest {
  storyboard: Storyboard;
  /** The picture of one of the case's photos (the full image stored on this device), or null when it cannot be read. */
  loadPhoto: (id: string) => Promise<Blob | null>;
  /** The clinic's logo as a data URL, or null. */
  logo: string | null;
  /** An audio context made inside the dentist's tap, or null for a silent film. */
  audio: AudioContext | null;
  signal?: AbortSignal;
  onProgress?: (p: VideoProgress) => void;
  /** The browser's pieces, replaced in tests. */
  env?: Partial<EngineEnv>;
}

export interface EngineEnv extends RendererDeps {
  now: () => number;
  raf: (cb: () => void) => void;
  isHidden: () => boolean;
  onVisibility: (cb: () => void) => () => void;
  isTypeSupported: (mime: string) => boolean;
  newRecorder: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  loadBitmap: (blob: Blob, maxSide: number) => Promise<Bitmap | null>;
  loadFonts: (lang: 'en' | 'ar') => Promise<void>;
  /** The canvas the film is drawn on and recorded from. */
  recordingCanvas: (w: number, h: number) => HTMLCanvasElement;
}

/** Longest side of a photo kept for the film (a card never shows more than about 1000 pixels). */
const PHOTO_MAX_SIDE = 1400;
const STEP_PHOTO_MAX_SIDE = 700;

async function scaled(source: CanvasImageSource, sw: number, sh: number, maxSide: number, makeCanvas: RendererDeps['makeCanvas']): Promise<Bitmap> {
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const cv = makeCanvas(w, h);
  (cv.getContext('2d') as CanvasRenderingContext2D).drawImage(source, 0, 0, w, h);
  return { src: cv as CanvasImageSource, w, h };
}

const browserEnv = (): EngineEnv => ({
  makeCanvas: (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  },
  recordingCanvas: (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  },
  now: () => performance.now(),
  raf: (cb) => void requestAnimationFrame(() => cb()),
  isHidden: () => document.visibilityState === 'hidden',
  onVisibility: (cb) => {
    document.addEventListener('visibilitychange', cb);
    return () => document.removeEventListener('visibilitychange', cb);
  },
  isTypeSupported: (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
  newRecorder: (stream, options) => new MediaRecorder(stream, options),
  async loadBitmap(blob, maxSide) {
    const make = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    };
    try {
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(blob);
        try {
          return await scaled(bmp, bmp.width, bmp.height, maxSide, make);
        } finally {
          bmp.close();
        }
      }
    } catch {
      /* fall back to an image element */
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await scaled(img, img.naturalWidth, img.naturalHeight, maxSide, make);
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  async loadFonts(lang) {
    if (typeof document === 'undefined' || !document.fonts) return;
    try {
      if (!document.fonts.check('700 40px "CC Fraunces"')) {
        const face = new FontFace('CC Fraunces', 'url(/fonts/fraunces.woff2)', { weight: '100 900' });
        document.fonts.add(await face.load());
      }
    } catch {
      /* the serif falls back to Georgia */
    }
    const wanted = lang === 'ar' ? ['500 40px "IBM Plex Sans Arabic"', '600 40px "IBM Plex Sans Arabic"', '700 40px "IBM Plex Sans Arabic"'] : ['500 40px "Inter Variable"', '700 40px "Inter Variable"', '800 40px "Inter Variable"'];
    await Promise.all(wanted.map((f) => document.fonts.load(f).catch(() => undefined)));
  },
});

/** The seconds the film wants a chime at: the start of every scene after the first, and the glint on the new smile. */
export function chimesOf(sb: Storyboard): number[] {
  const out = sb.scenes.slice(1).map((s) => s.start + 0.15);
  const after = sb.scenes.find((s) => s.kind === 'after');
  if (after) out.push(after.start + 1.1);
  return out.sort((a, b) => a - b);
}

export async function makeCaseVideo(req: VideoRequest): Promise<VideoResult> {
  const env: EngineEnv = { ...browserEnv(), ...req.env };
  const sb = req.storyboard;
  const t0 = env.now();
  const say = (p: Partial<VideoProgress> & { phase: VideoPhase; fraction: number }) => req.onProgress?.({ secondsLeft: null, paused: false, ...p });
  const cancelled = () => req.signal?.aborted === true;
  const stopIfCancelled = () => {
    if (cancelled()) throw new VideoError('cancelled');
  };

  const picked = pickMime((m) => env.isTypeSupported(m));
  if (!picked) throw new VideoError('unsupported');

  // ---- prepare: fonts, the clinic logo and every picture, one at a time (a case holds big photos; a phone must not decode them all together)
  say({ phase: 'prepare', fraction: 0 });
  await env.loadFonts(sb.lang);
  stopIfCancelled();
  let logo: Bitmap | null = null;
  if (sb.hasLogo && req.logo) {
    try {
      const blob = await (await fetch(req.logo)).blob();
      logo = await env.loadBitmap(blob, 512);
    } catch {
      logo = null;
    }
  }
  const stepIds = new Set(sb.scenes.flatMap((s) => (s.kind === 'steps' ? s.items.map((i) => i.photoId).filter((x): x is string => !!x) : [])));
  const photos = new Map<string, Bitmap>();
  let loaded = 0;
  for (const id of sb.photoIds) {
    stopIfCancelled();
    const blob = await req.loadPhoto(id);
    const bm = blob ? await env.loadBitmap(blob, stepIds.has(id) && !sb.scenes.some((s) => (s.kind === 'problem' || s.kind === 'after') && s.photos.includes(id)) ? STEP_PHOTO_MAX_SIDE : PHOTO_MAX_SIDE) : null;
    if (!bm) throw new VideoError('picture_failed');
    photos.set(id, bm);
    loaded++;
    say({ phase: 'prepare', fraction: 0.1 * (loaded / Math.max(1, sb.photoIds.length)) });
    await new Promise<void>((r) => env.raf(r));
  }
  const assets: Assets = { photos, logo };

  const canvas = env.recordingCanvas(sb.width, sb.height);
  const ctx = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null;
  if (!ctx) throw new VideoError('unsupported');
  const renderer = createRenderer(ctx, sb, assets, { makeCanvas: env.makeCanvas });
  renderer.frame(0);
  stopIfCancelled();
  const tPrepared = env.now();

  // ---- record
  const music: Music | null = req.audio ? makeMusic(req.audio, { duration: sb.duration, chimes: chimesOf(sb) }) : null;
  const stream = canvas.captureStream(FPS);
  if (music) for (const track of music.stream.getAudioTracks()) stream.addTrack(track);
  let recorder: MediaRecorder;
  try {
    recorder = env.newRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: videoBitrate(sb.width, sb.height), audioBitsPerSecond: AUDIO_BITRATE });
  } catch {
    music?.stop();
    throw new VideoError('unsupported');
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e: BlobEvent) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  let failed = false;
  recorder.onerror = () => {
    failed = true;
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  let drawn = 0;
  let maxDraw = 0;
  let paused = false;
  let pausedAt = 0;
  let pausedTotal = 0;
  let startAt = 0;
  let lastDraw = -1000;
  const frameGap = 1000 / FPS - 3;
  const offVisibility = env.onVisibility(() => {
    if (env.isHidden() && !paused && startAt) {
      paused = true;
      pausedAt = env.now();
      if (recorder.state === 'recording') recorder.pause();
      music?.pause();
      say({ phase: 'record', fraction: 0.1, secondsLeft: null, paused: true });
    } else if (!env.isHidden() && paused) {
      pausedTotal += env.now() - pausedAt;
      paused = false;
      if (recorder.state === 'paused') recorder.resume();
      music?.resume();
    }
  });

  const cleanup = () => {
    offVisibility();
    music?.stop();
    for (const track of stream.getTracks()) track.stop();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (cancelled()) return reject(new VideoError('cancelled'));
        if (failed) return reject(new VideoError('recorder_failed'));
        const now = env.now();
        if (!startAt) {
          startAt = now;
          recorder.start(1000);
          music?.start();
        }
        if (paused) return void env.raf(tick);
        const t = (now - startAt - pausedTotal) / 1000;
        if (now - lastDraw >= frameGap) {
          const d0 = env.now();
          renderer.frame(Math.min(t, sb.duration));
          maxDraw = Math.max(maxDraw, env.now() - d0);
          drawn++;
          lastDraw = now;
        }
        const left = Math.max(0, sb.duration - t);
        say({ phase: 'record', fraction: 0.1 + 0.88 * clamp01(t / sb.duration), secondsLeft: left });
        if (t >= sb.duration) return resolve();
        env.raf(tick);
      };
      env.raf(tick);
    });
    say({ phase: 'finish', fraction: 0.98 });
    // the last picture is held for a moment so the recorder takes it, then the recorder is closed and its last piece collected
    renderer.frame(sb.duration);
    await new Promise<void>((r) => env.raf(r));
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    if (failed) throw new VideoError('recorder_failed');
  } catch (e) {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      /* already closed */
    }
    cleanup();
    throw e;
  }
  cleanup();
  const mime = recorder.mimeType || picked.mime;
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  const end = env.now();
  say({ phase: 'finish', fraction: 1, secondsLeft: 0 });
  return {
    blob,
    mime,
    container: mime.startsWith('video/mp4') ? 'mp4' : 'webm',
    width: sb.width,
    height: sb.height,
    seconds: sb.duration,
    bytes: blob.size,
    prepareMs: Math.round(tPrepared - t0),
    recordMs: Math.round(end - tPrepared),
    totalMs: Math.round(end - t0),
    framesDrawn: drawn,
    maxDrawMs: Math.round(maxDraw * 10) / 10,
    music: !!music,
  };
}

export { FONT_AR, FONT_SANS, FONT_SERIF };
