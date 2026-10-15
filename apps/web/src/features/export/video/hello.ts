import type { Bitmap } from './draw';
import { MAX_HELLO_SECONDS } from './storyboard';
import { MUSIC_RATE, type Pcm } from './music';
import { FPS } from './timeline';

/**
 * THE DENTIST'S OWN HELLO. A short clip the dentist recorded with the phone's front camera (or picked from the device) is placed at the start of the film. Everything here
 * happens on the device: the clip is read from the device's own storage, its pictures are taken one by one at the exact second of each film frame, and its sound is mixed
 * over the music, with the music ducked under the voice. Nothing is uploaded and nothing is sent anywhere.
 */

/** The clip may be at most this long (the rule lives with the storyboard). */
export { MAX_HELLO_SECONDS };
/** The shortest clip worth keeping. */
export const MIN_HELLO_SECONDS = 1;
/** How far the music goes down while the dentist speaks (a share of its own level), and how long it takes to come back. */
export const DUCK_LEVEL = 0.22;
export const DUCK_RELEASE = 0.6;
/** The voice is brought up to this peak (never made more than `MAX_VOICE_GAIN` times louder: a quiet room should not turn into hiss). */
export const VOICE_PEAK = 0.85;
export const MAX_VOICE_GAIN = 4;

/** What is kept of a hello: the clip as the device made it, which part of it is used, and what is known about it. */
export interface HelloClip {
  blob: Blob;
  /** Seconds into the clip where the film starts using it, and where it stops (at most `MAX_HELLO_SECONDS` apart). */
  start: number;
  end: number;
  /** The clip has a sound track. */
  hasAudio: boolean;
  /** The picture's size in pixels. */
  w: number;
  h: number;
}

/** The part of a clip that is used, forced into the rules: inside the clip, at least a second, at most ten. */
export function trimWindow(duration: number, start: number, end: number): { start: number; end: number } {
  const d = Number.isFinite(duration) && duration > 0 ? duration : MAX_HELLO_SECONDS;
  let s = Math.min(Math.max(0, Number.isFinite(start) ? start : 0), Math.max(0, d - Math.min(MIN_HELLO_SECONDS, d)));
  let e = Math.min(d, Number.isFinite(end) ? end : d);
  if (e - s > MAX_HELLO_SECONDS) e = s + MAX_HELLO_SECONDS;
  if (e - s < Math.min(MIN_HELLO_SECONDS, d)) e = Math.min(d, s + Math.min(MIN_HELLO_SECONDS, d));
  if (e - s < Math.min(MIN_HELLO_SECONDS, d)) s = Math.max(0, e - MIN_HELLO_SECONDS);
  return { start: s, end: e };
}

/** The seconds of a clip as the film uses them, a whole number of frames. */
export const helloSeconds = (clip: Pick<HelloClip, 'start' | 'end'>): number => Math.round(Math.min(MAX_HELLO_SECONDS, Math.max(0, clip.end - clip.start)) * FPS) / FPS;

/** The level of the music at second `t` when a voice speaks from 0 to `voiceEnd`: low while it speaks, coming back smoothly after. */
export function duckGain(t: number, voiceEnd: number): number {
  if (t <= voiceEnd) return DUCK_LEVEL;
  const k = Math.min(1, (t - voiceEnd) / DUCK_RELEASE);
  const s = k * k * (3 - 2 * k);
  return DUCK_LEVEL + (1 - DUCK_LEVEL) * s;
}

/** A sound made of one or two channels, at any rate. */
export interface Channels {
  channels: Float32Array[];
  sampleRate: number;
}

/** The part `[start, end)` of a sound, as two channels at `rate`, by linear interpolation (a mono sound is put on both sides). */
export function voiceOf(src: Channels, start: number, end: number, rate = MUSIC_RATE): Pcm {
  const n = Math.max(0, Math.round((end - start) * rate));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const a = src.channels[0] ?? new Float32Array(0);
  const b = src.channels[1] ?? a;
  const at = (ch: Float32Array, x: number): number => {
    const i = Math.floor(x);
    if (i < 0 || i >= ch.length) return 0;
    const f = x - i;
    return ch[i]! * (1 - f) + (ch[i + 1] ?? ch[i]!) * f;
  };
  for (let i = 0; i < n; i++) {
    const x = (start + i / rate) * src.sampleRate;
    left[i] = at(a, x);
    right[i] = at(b, x);
  }
  return { left, right, sampleRate: rate, seconds: n / rate, bpm: 0 };
}

/**
 * The film's sound with the dentist's voice in it: the music (or silence, when there is none) with its level taken down under the voice, and the voice added at the start,
 * brought up to a good level. Nothing is clipped: the sum is kept inside -1 .. 1. `seconds` is the film's length.
 */
export function mixVoice(music: Pcm | null, voice: Pcm, seconds: number): Pcm {
  const rate = music?.sampleRate ?? voice.sampleRate;
  const n = Math.max(music?.left.length ?? 0, Math.round(seconds * rate));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < voice.left.length; i++) peak = Math.max(peak, Math.abs(voice.left[i]!), Math.abs(voice.right[i]!));
  const gain = peak > 0 ? Math.min(MAX_VOICE_GAIN, VOICE_PEAK / peak) : 1;
  const voiceEnd = voice.left.length / voice.sampleRate;
  // the music is ducked in steps of 441 samples (10 ms): the curve is smooth, the work is small
  const STEP = 441;
  for (let at = 0; at < n; at += STEP) {
    const g = music ? duckGain(at / rate, voiceEnd) : 0;
    const to = Math.min(n, at + STEP);
    for (let i = at; i < to; i++) {
      const ml = music && i < music.left.length ? music.left[i]! : 0;
      const mr = music && i < music.right.length ? music.right[i]! : 0;
      const vl = i < voice.left.length ? voice.left[i]! * gain : 0;
      const vr = i < voice.right.length ? voice.right[i]! * gain : 0;
      left[i] = Math.max(-1, Math.min(1, ml * g + vl));
      right[i] = Math.max(-1, Math.min(1, mr * g + vr));
    }
  }
  return { left, right, sampleRate: rate, seconds: n / rate, bpm: music?.bpm ?? 0 };
}

// ----------------------------------------------------------------------------------------------------------------- the picture of the clip

/** The clip's pictures, one at a time, at the second the film asks for. */
export interface HelloSource {
  /** Bring the clip's picture at `t` seconds (from the start of the part that is used) into `current`. Resolves when it is there. */
  seek(t: number): Promise<void>;
  readonly current: Bitmap | null;
  dispose(): void;
}

/** The browser's pieces for reading a clip, replaced in tests. */
export interface HelloEnv {
  makeCanvas: (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas;
}

/** The biggest size a clip's picture is kept at (the frame it is drawn in is never bigger). */
const MAX_SIDE = 1080;

const once = (el: EventTarget, ok: string, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const done = (v: boolean) => {
      clearTimeout(timer);
      el.removeEventListener(ok, onOk);
      el.removeEventListener('error', onErr);
      resolve(v);
    };
    const onOk = () => done(true);
    const onErr = () => done(false);
    const timer = setTimeout(() => done(false), ms);
    el.addEventListener(ok, onOk, { once: true });
    el.addEventListener('error', onErr, { once: true });
  });

/** Open a clip so its pictures can be taken one by one. Null when the browser cannot play it. */
export async function openHelloVideo(clip: HelloClip, env: HelloEnv): Promise<HelloSource | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(clip.blob);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  const ready = v.readyState >= 2 || (await once(v, 'loadeddata', 15_000));
  if (!ready || !v.videoWidth || !v.videoHeight) {
    URL.revokeObjectURL(url);
    return null;
  }
  const k = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
  const w = Math.max(2, Math.round(v.videoWidth * k));
  const h = Math.max(2, Math.round(v.videoHeight * k));
  const canvas = env.makeCanvas(w, h);
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.imageSmoothingQuality = 'high';
  let current: Bitmap | null = null;
  let at = -1;
  return {
    async seek(t) {
      const target = Math.min(clip.end - 0.001, Math.max(clip.start, clip.start + t));
      if (Math.abs(target - at) < 1e-4 && current) return;
      at = target;
      if (Math.abs(v.currentTime - target) > 1e-4) {
        v.currentTime = target;
        await once(v, 'seeked', 4000);
      }
      g.drawImage(v, 0, 0, w, h);
      current = { src: canvas as CanvasImageSource, w, h };
    },
    get current() {
      return current;
    },
    dispose() {
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    },
  };
}

/** The sound of a clip, decoded by the browser, or null when the clip has none or the browser cannot read it. */
export async function decodeClipSound(blob: Blob): Promise<Channels | null> {
  try {
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ac = new Ctor();
    try {
      const buf = await ac.decodeAudioData(await blob.arrayBuffer());
      const channels = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i).slice());
      return channels.length ? { channels, sampleRate: buf.sampleRate } : null;
    } finally {
      void ac.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}
