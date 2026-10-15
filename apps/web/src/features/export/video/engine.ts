import { createRenderer, type Assets, type Bitmap, type RendererDeps } from './draw';
import { decodeSize, photoNeeds } from './layout';
import { decodeClipSound, mixVoice, openHelloVideo, voiceOf, type Channels, type HelloClip, type HelloSource } from './hello';
import { MUSIC_RATE, playLive, synthesizeAsync, type Pcm } from './music';
import { AUDIO_BITRATE, FPS, H264_CODECS, pickMime, videoBitrate } from './record';
import { resolveStyle } from './style';
import { cuesOf } from './storyboard';
import { filmFrameCount, frameDurationUs, frameTimestampUs, frameTime } from './timeline';
import type { MusicMood, Storyboard } from './types';

/**
 * THE ENGINE: makes the film on the device. Nothing is sent anywhere. It is loaded only when a video is made (`import()`), so the app's first load does not carry it.
 *
 * Two ways to record, the first whenever the browser has it:
 *  1. WEBCODECS (Chrome, Edge, Safari 16.4+ and others): every frame is drawn at its exact time (`i / 30` s) on a fixed clock and handed to the browser's H.264
 *     encoder; the music is calculated as samples (`music.ts`) and handed to the AAC encoder; a small MP4 writer puts them in a file. No frame is ever skipped or doubled,
 *     the picture is the same however slow the computer is, and the film is made faster than it plays.
 *  2. THE RECORDER (everything else): the canvas is recorded live with MediaRecorder. The canvas stream is driven by hand (`captureStream(0)` and `requestFrame()` after
 *     each drawn frame on the same fixed 30-per-second steps), so the recorder gets exactly the frames that were drawn rather than sampling the canvas on its own clock.
 *     It runs in real time, pauses when the screen is hidden and carries on when the dentist comes back.
 * Either way it never blocks the page (it gives the screen a moment between slices of work), reports honest progress (at most four times a second), and can be cancelled.
 */

export type VideoPhase = 'prepare' | 'record' | 'finish';
export type RecordPath = 'webcodecs' | 'recorder';

export interface VideoProgress {
  phase: VideoPhase;
  /** 0..1 over the whole job (preparing counts for the first part). */
  fraction: number;
  /** Seconds still to go while recording; null while preparing. */
  secondsLeft: number | null;
  /** The screen is hidden: the film waits for the dentist to come back (the recorder path only). */
  paused: boolean;
}

export interface VideoResult {
  blob: Blob;
  /** What the browser really made (`video/mp4`, or `video/mp4;codecs=...` / `video/webm;codecs=...` from the recorder). */
  mime: string;
  container: 'mp4' | 'webm';
  width: number;
  height: number;
  /** Length of the film in seconds. */
  seconds: number;
  bytes: number;
  /** Which way it was recorded. */
  path: RecordPath;
  /** The bits per second asked of the picture (not counting the sound). */
  bitrate: number;
  /** What it took, in milliseconds. */
  prepareMs: number;
  recordMs: number;
  totalMs: number;
  /** The frames the film has, the frames that were drawn, and (WebCodecs) the frames the encoder gave back; null where the browser does not say (the recorder). */
  framesExpected: number;
  framesDrawn: number;
  framesDelivered: number | null;
  /** The slowest frame to draw, in milliseconds. */
  maxDrawMs: number;
  /** There is sound in the file (the music, the dentist's voice, or both). */
  music: boolean;
  /** The dentist's own voice is in the file. */
  voice: boolean;
  /** The dentist's own hello is in the film. */
  hello: boolean;
  /** The mood of the music that is in the file, or 'none'. */
  mood: MusicMood;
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
  /**
   * An audio context made inside the dentist's tap, or null. Only the recorder path plays the music through it; with WebCodecs the music is encoded straight from its
   * samples and the context is not used.
   */
  audio: AudioContext | null;
  /** The music. Left out: calm when an audio context was given, none otherwise. */
  mood?: MusicMood;
  /** The dentist's own hello (the storyboard has its scene): its pictures are read from the clip one by one and its voice is mixed over the music. Stays on the device. */
  hello?: HelloClip | null;
  /** Force a way of recording (measuring, tests). Default: WebCodecs where the browser can, else the recorder. */
  path?: 'auto' | RecordPath;
  signal?: AbortSignal;
  /** At most four times a second. */
  onProgress?: (p: VideoProgress) => void;
  /** The browser's pieces, replaced in tests. */
  env?: Partial<EngineEnv>;
}

export interface EngineEnv extends RendererDeps {
  now: () => number;
  raf: (cb: () => void) => void;
  /** Give the browser a moment to draw and to handle taps. */
  yieldNow: () => Promise<void>;
  /** Wait this many milliseconds (a real timer). */
  sleep: (ms: number) => Promise<void>;
  isHidden: () => boolean;
  onVisibility: (cb: () => void) => () => void;
  isTypeSupported: (mime: string) => boolean;
  newRecorder: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  /** A picture decoded once, at most `size` big (never enlarged), with a small blurred copy for the fill behind it. */
  loadBitmap: (blob: Blob, size: { w: number; h: number }) => Promise<Bitmap | null>;
  loadFonts: (lang: 'en' | 'ar') => Promise<void>;
  /** The canvas the film is drawn on and recorded from. */
  recordingCanvas: (w: number, h: number) => HTMLCanvasElement;
  /** The browser's encoders, or null where it has none. */
  codecs: CodecsEnv | null;
  /** The MP4 writer, loaded only now. */
  loadMuxer: () => Promise<typeof import('mp4-muxer')>;
  /** The dentist's hello, opened so its pictures can be taken one by one; null where the browser cannot play it. */
  openHello: (clip: HelloClip) => Promise<HelloSource | null>;
  /** The sound of a clip, or null. */
  decodeSound: (blob: Blob) => Promise<Channels | null>;
}

export interface CodecsEnv {
  /** The configuration if the browser can encode it, else null. */
  videoConfig: (config: VideoEncoderConfig) => Promise<VideoEncoderConfig | null>;
  audioConfig: (config: AudioEncoderConfig) => Promise<AudioEncoderConfig | null>;
  newVideoEncoder: (init: VideoEncoderInit) => VideoEncoder;
  newAudioEncoder: (init: AudioEncoderInit) => AudioEncoder;
  newVideoFrame: (source: HTMLCanvasElement, init: VideoFrameInit) => VideoFrame;
  newAudioData: (init: AudioDataInit) => AudioData;
}

const SCALE_STEPS = 6;

/** Draw `source` (of `sw x sh`) into a new canvas of `w x h`, in steps of at most a half, so a big photo shrinks smoothly. */
function shrink(source: CanvasImageSource, sw: number, sh: number, w: number, h: number, make: RendererDeps['makeCanvas']): HTMLCanvasElement | OffscreenCanvas {
  let cur = source;
  let cw = sw;
  let ch = sh;
  for (let i = 0; i < SCALE_STEPS && (cw > w * 2 || ch > h * 2); i++) {
    const nw = Math.max(w, Math.round(cw / 2));
    const nh = Math.max(h, Math.round(ch / 2));
    const step = make(nw, nh);
    const g = step.getContext('2d') as CanvasRenderingContext2D;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, nw, nh);
    cur = step as CanvasImageSource;
    cw = nw;
    ch = nh;
  }
  const out = make(w, h);
  const g = out.getContext('2d') as CanvasRenderingContext2D;
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur, 0, 0, w, h);
  return out;
}

/** The small blurred copy of a picture that fills a frame behind the whole picture: shrunk to a few pixels, then enlarged (the enlarging is the blur). */
function softCopy(source: CanvasImageSource, w: number, h: number, make: RendererDeps['makeCanvas']): { soft: CanvasImageSource; softW: number; softH: number } {
  const k = 24 / Math.max(w, h);
  const tw = Math.max(2, Math.round(w * k));
  const th = Math.max(2, Math.round(h * k));
  const tiny = shrink(source, w, h, tw, th, make);
  const mk = 96 / Math.max(tw, th);
  const mw = Math.max(2, Math.round(tw * mk));
  const mh = Math.max(2, Math.round(th * mk));
  const mid = make(mw, mh);
  const g = mid.getContext('2d') as CanvasRenderingContext2D;
  g.imageSmoothingQuality = 'high';
  g.drawImage(tiny as CanvasImageSource, 0, 0, mw, mh);
  return { soft: mid as CanvasImageSource, softW: mw, softH: mh };
}

const makeDomCanvas = (w: number, h: number): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

async function decodeAt(source: CanvasImageSource, sw: number, sh: number, size: { w: number; h: number }): Promise<Bitmap> {
  const k = Math.min(1, size.w / sw, size.h / sh);
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const cv = shrink(source, sw, sh, w, h, makeDomCanvas);
  return { src: cv as CanvasImageSource, w, h, ...softCopy(cv as CanvasImageSource, w, h, makeDomCanvas) };
}

/** The browser's encoders, if it has them all. */
function browserCodecs(): CodecsEnv | null {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  return {
    async videoConfig(config) {
      try {
        const r = await VideoEncoder.isConfigSupported(config);
        return r.supported ? (r.config ?? config) : null;
      } catch {
        return null;
      }
    },
    async audioConfig(config) {
      if (typeof AudioEncoder === 'undefined') return null;
      try {
        const r = await AudioEncoder.isConfigSupported(config);
        return r.supported ? (r.config ?? config) : null;
      } catch {
        return null;
      }
    },
    newVideoEncoder: (init) => new VideoEncoder(init),
    newAudioEncoder: (init) => new AudioEncoder(init),
    newVideoFrame: (source, init) => new VideoFrame(source, init),
    newAudioData: (init) => new AudioData(init),
  };
}

export const browserEnv = (): EngineEnv => ({
  makeCanvas: makeDomCanvas,
  recordingCanvas: makeDomCanvas,
  now: () => performance.now(),
  raf: (cb) => void requestAnimationFrame(() => cb()),
  sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
  yieldNow: () =>
    new Promise<void>((resolve) => {
      // a message to ourselves: the browser draws and handles taps first, and (unlike a timer) a hidden tab does not slow it to once a second
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(0);
    }),
  isHidden: () => document.visibilityState === 'hidden',
  onVisibility: (cb) => {
    document.addEventListener('visibilitychange', cb);
    return () => document.removeEventListener('visibilitychange', cb);
  },
  isTypeSupported: (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
  newRecorder: (stream, options) => new MediaRecorder(stream, options),
  async loadBitmap(blob, size) {
    try {
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(blob);
        try {
          return await decodeAt(bmp, bmp.width, bmp.height, size);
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
      return await decodeAt(img, img.naturalWidth, img.naturalHeight, size);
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
    const wanted = lang === 'ar' ? ['500 40px "IBM Plex Sans Arabic"', '600 40px "IBM Plex Sans Arabic"', '700 40px "IBM Plex Sans Arabic"'] : ['500 40px "Inter Variable"', '600 40px "Inter Variable"', '700 40px "Inter Variable"', '800 40px "Inter Variable"'];
    await Promise.all(wanted.map((f) => document.fonts.load(f).catch(() => undefined)));
  },
  codecs: browserCodecs(),
  loadMuxer: () => import('mp4-muxer'),
  openHello: (clip) => openHelloVideo(clip, { makeCanvas: makeDomCanvas }),
  decodeSound: decodeClipSound,
});

// ----------------------------------------------------------------------------------------------------------------- the shared preparation

interface Prepared {
  canvas: HTMLCanvasElement;
  renderer: ReturnType<typeof createRenderer>;
  pcm: Pcm | null;
  /** The hello's pictures, or null (no hello, or the browser could not play the clip: the scene then shows its drawn stand-in). */
  hello: HelloSource | null;
  /** Seconds of the film the hello fills (0 when there is none). */
  helloEnd: number;
  voice: boolean;
  tPrepared: number;
}

interface Job {
  req: VideoRequest;
  env: EngineEnv;
  sb: Storyboard;
  mood: MusicMood;
  /** The music's samples are needed (WebCodecs encodes them; the recorder plays them through an audio context). */
  needPcm: boolean;
  t0: number;
  say: (p: Partial<VideoProgress> & { phase: VideoPhase; fraction: number }) => void;
  stopIfCancelled: () => void;
}

/** Share of the whole job the preparation counts for. */
const PREPARE_SHARE = 0.14;

async function prepare(j: Job): Promise<Prepared> {
  const { env, sb, req } = j;
  j.say({ phase: 'prepare', fraction: 0 });
  await env.loadFonts(sb.lang);
  j.stopIfCancelled();
  const style = resolveStyle(sb.style, sb.brand, sb.lang);

  let logo: Bitmap | null = null;
  if (sb.hasLogo && req.logo) {
    try {
      const blob = await (await fetch(req.logo)).blob();
      logo = await env.loadBitmap(blob, { w: 512, h: 512 });
    } catch {
      logo = null;
    }
  }

  // every picture is decoded ONCE, at the size it is drawn, one at a time (a case holds big photos; a phone must not decode them all together)
  const needs = photoNeeds(sb, style.radius);
  const photos = new Map<string, Bitmap>();
  let loaded = 0;
  for (const id of sb.photoIds) {
    j.stopIfCancelled();
    const blob = await req.loadPhoto(id);
    const bm = blob ? await env.loadBitmap(blob, decodeSize(needs.get(id))) : null;
    if (!bm) throw new VideoError('picture_failed');
    photos.set(id, bm);
    loaded++;
    j.say({ phase: 'prepare', fraction: PREPARE_SHARE * 0.6 * (loaded / Math.max(1, sb.photoIds.length)) });
    await env.yieldNow();
  }
  // the dentist's own hello: the clip is opened here and its pictures are taken later, one at the second of each frame
  const helloScene = sb.scenes.find((s) => s.kind === 'hello' && s.on);
  let helloSrc: HelloSource | null = null;
  let voiceChannels: Pcm | null = null;
  if (helloScene && req.hello) {
    helloSrc = await env.openHello(req.hello).catch(() => null);
    if (req.hello.hasAudio) {
      const snd = await env.decodeSound(req.hello.blob).catch(() => null);
      if (snd) voiceChannels = voiceOf(snd, req.hello.start, req.hello.start + (helloScene.end - helloScene.start), MUSIC_RATE);
    }
  }
  j.stopIfCancelled();
  const assets: Assets = { photos, logo, hello: helloSrc ? { get current() { return helloSrc!.current; } } : null };

  const canvas = env.recordingCanvas(sb.width, sb.height);
  const ctx = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null;
  if (!ctx) throw new VideoError('unsupported');
  const renderer = createRenderer(ctx, sb, assets, { makeCanvas: env.makeCanvas }, style);
  renderer.frame(0);
  j.stopIfCancelled();

  // the music is calculated now, before anything is recorded, so the same samples serve both ways of recording
  let pcm: Pcm | null = null;
  if ((j.mood !== 'none' || voiceChannels) && j.needPcm) {
    pcm = j.mood === 'none' ? null : await synthesizeAsync(
      { mood: j.mood, duration: sb.duration, cues: cuesOf(sb) },
      {
        signal: req.signal,
        onProgress: (f) => j.say({ phase: 'prepare', fraction: PREPARE_SHARE * (0.6 + 0.4 * f) }),
      },
    ).catch((e) => {
      if ((e as Error)?.name === 'AbortError') throw new VideoError('cancelled');
      throw e;
    });
    // the dentist's voice over the music, the music taken down under it
    if (voiceChannels) pcm = mixVoice(pcm, voiceChannels, sb.duration);
  }
  j.say({ phase: 'prepare', fraction: PREPARE_SHARE });
  return { canvas, renderer, pcm, hello: helloSrc, helloEnd: helloScene && helloSrc ? helloScene.end : 0, voice: !!voiceChannels && !!pcm, tPrepared: env.now() };
}

// ----------------------------------------------------------------------------------------------------------------- way 1: WebCodecs

interface CodecPlan {
  video: VideoEncoderConfig;
  audio: AudioEncoderConfig | null;
}

/** The encoder settings the browser can do, or null (then the recorder is used). */
async function planCodecs(env: EngineEnv, sb: Storyboard, wantMusic: boolean): Promise<CodecPlan | null> {
  const codecs = env.codecs;
  if (!codecs) return null;
  const bitrate = videoBitrate(sb.width, sb.height, sb.duration);
  let video: VideoEncoderConfig | null = null;
  for (const codec of H264_CODECS) {
    video = await codecs.videoConfig({ codec, width: sb.width, height: sb.height, bitrate, framerate: FPS, latencyMode: 'quality', bitrateMode: 'variable', contentHint: 'detail', avc: { format: 'avc' } });
    if (video) break;
  }
  if (!video) return null;
  let audio: AudioEncoderConfig | null = null;
  if (wantMusic) {
    audio = await codecs.audioConfig({ codec: 'mp4a.40.2', sampleRate: MUSIC_RATE, numberOfChannels: 2, bitrate: AUDIO_BITRATE });
    // no AAC here: the recorder path may still be able to record the sound
    if (!audio) return null;
  }
  return { video, audio };
}

const sleepFrames = 8;

/** How long an encoder may give nothing back, with work waiting, before it is taken for stuck (a hardware encoder can hang on some machines). */
export const STALL_MS = 10_000;

/** The encoder stopped answering. The engine then tries the software encoder, then the recorder. */
class CodecStall extends Error {
  constructor() {
    super('encoder stalled');
    this.name = 'CodecStall';
  }
}

async function encodeWithCodecs(j: Job, p: Prepared, plan: CodecPlan): Promise<VideoResult> {
  let lastOut = j.env.now();
  const { env, sb } = j;
  const codecs = env.codecs!;
  const { Muxer, ArrayBufferTarget } = await env.loadMuxer();
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width: sb.width, height: sb.height, frameRate: FPS },
    ...(plan.audio && p.pcm ? { audio: { codec: 'aac' as const, numberOfChannels: 2, sampleRate: p.pcm.sampleRate } } : {}),
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let failure: Error | null = null;
  let delivered = 0;
  const venc = codecs.newVideoEncoder({
    output: (chunk, meta) => {
      delivered++;
      lastOut = env.now();
      muxer.addVideoChunk(chunk, meta);
    },
    error: (e) => {
      failure = e;
    },
  });
  const aenc = plan.audio && p.pcm
    ? codecs.newAudioEncoder({
        output: (chunk, meta) => {
          lastOut = env.now();
          muxer.addAudioChunk(chunk, meta);
        },
        error: (e) => {
          failure = e;
        },
      })
    : null;
  const closeAll = () => {
    for (const e of [venc, aenc]) {
      try {
        if (e && e.state !== 'closed') e.close();
      } catch {
        /* already closed */
      }
    }
  };
  const check = () => {
    j.stopIfCancelled();
    if (failure) throw new VideoError('recorder_failed', errorText(failure));
    if (venc.encodeQueueSize > 0 && env.now() - lastOut > STALL_MS) throw new CodecStall();
  };
  /** Wait for an encoder to finish its queue, but not for ever. */
  const finish = async (e: VideoEncoder | AudioEncoder) => {
    const done = e.flush().then(() => true);
    for (;;) {
      if (await Promise.race([done, env.sleep(500).then(() => false)])) return;
      check();
      if (env.now() - lastOut > STALL_MS) throw new CodecStall();
    }
  };

  const total = filmFrameCount(sb.duration);
  let drawn = 0;
  let maxDraw = 0;
  let lastReport = -1000;
  const tStart = env.now();
  try {
    venc.configure(plan.video);
    aenc?.configure(plan.audio!);
    let lastYield = env.now();
    for (let i = 0; i < total; i++) {
      check();
      // inside the hello, the clip is brought to this frame's second first (the frame is then drawn from it)
      if (p.hello && frameTime(i) < p.helloEnd) await p.hello.seek(frameTime(i));
      const d0 = env.now();
      p.renderer.frame(frameTime(i));
      maxDraw = Math.max(maxDraw, env.now() - d0);
      drawn++;
      const frame = codecs.newVideoFrame(p.canvas, { timestamp: frameTimestampUs(i), duration: frameDurationUs(i) });
      try {
        venc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      } finally {
        frame.close();
      }
      // the encoder works on its own; keep its queue short, and give the screen a moment now and then
      while (venc.encodeQueueSize > 6) {
        check();
        await env.yieldNow();
      }
      const now = env.now();
      if (now - lastReport >= 250) {
        lastReport = now;
        const rate = (i + 1) / Math.max(1, now - tStart);
        j.say({ phase: 'record', fraction: PREPARE_SHARE + (0.97 - PREPARE_SHARE) * ((i + 1) / total), secondsLeft: Math.max(0, (total - i - 1) / Math.max(rate, 1e-6) / 1000) });
      }
      if (i % sleepFrames === sleepFrames - 1 || now - lastYield > 12) {
        await env.yieldNow();
        lastYield = env.now();
      }
    }
    // the sound
    if (aenc && p.pcm) {
      const { left, right, sampleRate } = p.pcm;
      const CHUNK = 4096;
      for (let at = 0; at < left.length; at += CHUNK) {
        check();
        const n = Math.min(CHUNK, left.length - at);
        const data = new Float32Array(n * 2);
        data.set(left.subarray(at, at + n), 0);
        data.set(right.subarray(at, at + n), n);
        const ad = codecs.newAudioData({ format: 'f32-planar', sampleRate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((at * 1_000_000) / sampleRate), data });
        try {
          aenc.encode(ad);
        } finally {
          ad.close();
        }
        while (aenc.encodeQueueSize > 12) {
          check();
          await env.yieldNow();
        }
        if ((at / CHUNK) % 24 === 23) await env.yieldNow();
      }
    }
    j.say({ phase: 'finish', fraction: 0.98 });
    await finish(venc);
    if (aenc) await finish(aenc);
    check();
    muxer.finalize();
  } catch (e) {
    closeAll();
    throw e;
  }
  closeAll();
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  const end = env.now();
  j.say({ phase: 'finish', fraction: 1, secondsLeft: 0 });
  return {
    blob,
    mime: 'video/mp4',
    container: 'mp4',
    width: sb.width,
    height: sb.height,
    seconds: sb.duration,
    bytes: blob.size,
    path: 'webcodecs',
    bitrate: videoBitrate(sb.width, sb.height, sb.duration),
    prepareMs: Math.round(p.tPrepared - j.t0),
    recordMs: Math.round(end - p.tPrepared),
    totalMs: Math.round(end - j.t0),
    framesExpected: total,
    framesDrawn: drawn,
    framesDelivered: delivered,
    maxDrawMs: Math.round(maxDraw * 10) / 10,
    music: !!p.pcm,
    voice: p.voice,
    hello: !!p.hello,
    mood: p.pcm && j.mood !== 'none' ? j.mood : 'none',
  };
}

// ----------------------------------------------------------------------------------------------------------------- way 2: the recorder

async function recordLive(j: Job, p: Prepared, picked: { mime: string; container: 'mp4' | 'webm' }): Promise<VideoResult> {
  const { env, sb, req } = j;
  const total = filmFrameCount(sb.duration);
  const stepMs = 1000 / FPS;

  const music = p.pcm && req.audio ? playLive(req.audio, p.pcm) : null;
  // the stream is driven by hand: a frame goes to the recorder when we say so, right after it was drawn, not when the browser's own clock happens to sample the canvas
  const stream = p.canvas.captureStream(0);
  const vtrack = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
  const manual = !!vtrack && typeof vtrack.requestFrame === 'function';
  const stream2 = manual ? stream : p.canvas.captureStream(FPS);
  if (music) for (const track of music.stream.getAudioTracks()) stream2.addTrack(track);
  let recorder: MediaRecorder;
  try {
    recorder = env.newRecorder(stream2, { mimeType: picked.mime, videoBitsPerSecond: videoBitrate(sb.width, sb.height, sb.duration), audioBitsPerSecond: AUDIO_BITRATE });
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
  let lastReport = -1000;
  const offVisibility = env.onVisibility(() => {
    if (env.isHidden() && !paused && startAt) {
      paused = true;
      pausedAt = env.now();
      if (recorder.state === 'recording') recorder.pause();
      music?.pause();
      j.say({ phase: 'record', fraction: PREPARE_SHARE, secondsLeft: null, paused: true });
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
    for (const track of stream2.getTracks()) track.stop();
  };

  try {
    await new Promise<void>((resolve, reject) => {
      let i = 0;
      let seeking = false;
      let seekedFor = -1;
      const tick = () => {
        if (j.req.signal?.aborted) return reject(new VideoError('cancelled'));
        if (failed) return reject(new VideoError('recorder_failed'));
        const now = env.now();
        if (!startAt) {
          startAt = now;
          recorder.start(1000);
          music?.start();
        }
        if (paused) return void env.raf(tick);
        // frame i is due at i / 30 s of film time; it is drawn at that moment or the first tick after it, never earlier, and never skipped
        const due = startAt + pausedTotal + i * stepMs;
        if (now >= due - 2) {
          // inside the hello the clip is brought to this frame's second first; the film waits for it (a frame is late, never skipped)
          if (p.hello && frameTime(i) < p.helloEnd && seekedFor !== i) {
            if (!seeking) {
              seeking = true;
              const at = i;
              void p.hello
                .seek(frameTime(at))
                .catch(() => undefined)
                .finally(() => {
                  seekedFor = at;
                  seeking = false;
                });
            }
            return void env.raf(tick);
          }
          const d0 = env.now();
          p.renderer.frame(frameTime(i));
          if (manual) vtrack!.requestFrame!();
          maxDraw = Math.max(maxDraw, env.now() - d0);
          drawn++;
          i++;
          if (now - lastReport >= 250) {
            lastReport = now;
            j.say({ phase: 'record', fraction: PREPARE_SHARE + (0.97 - PREPARE_SHARE) * (i / total), secondsLeft: Math.max(0, (total - i) / FPS) });
          }
          if (i >= total) return resolve();
        }
        env.raf(tick);
      };
      env.raf(tick);
    });
    j.say({ phase: 'finish', fraction: 0.98 });
    // the last picture is held for one more step so the recorder takes it, then the recorder is closed and its last piece collected
    await new Promise<void>((r) => env.raf(r));
    if (manual) vtrack!.requestFrame!();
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
  j.say({ phase: 'finish', fraction: 1, secondsLeft: 0 });
  return {
    blob,
    mime,
    container: mime.startsWith('video/mp4') ? 'mp4' : 'webm',
    width: sb.width,
    height: sb.height,
    seconds: sb.duration,
    bytes: blob.size,
    path: 'recorder',
    bitrate: videoBitrate(sb.width, sb.height, sb.duration),
    prepareMs: Math.round(p.tPrepared - j.t0),
    recordMs: Math.round(end - p.tPrepared),
    totalMs: Math.round(end - j.t0),
    framesExpected: total,
    framesDrawn: drawn,
    framesDelivered: null,
    maxDrawMs: Math.round(maxDraw * 10) / 10,
    music: !!music,
    voice: !!music && p.voice,
    hello: !!p.hello,
    mood: music && j.mood !== 'none' ? j.mood : 'none',
  };
}

// ----------------------------------------------------------------------------------------------------------------- the one call

export async function makeCaseVideo(req: VideoRequest): Promise<VideoResult> {
  const env: EngineEnv = { ...browserEnv(), ...req.env };
  const sb = req.storyboard;
  const mood: MusicMood = req.mood ?? (req.audio ? 'calm' : 'none');
  const t0 = env.now();
  // progress is told at most four times a second (the last word, "done", is always told)
  let lastTold = -1e9;
  let lastPhase: VideoPhase | null = null;
  let top = 0;
  const say: Job['say'] = (p0) => {
    const now = env.now();
    // a second try never makes the bar go back
    const p = { ...p0, fraction: p0.fraction >= 1 ? 1 : Math.max(top, p0.fraction) };
    top = p.fraction;
    if (p.fraction < 1 && !p.paused && p.phase === lastPhase && now - lastTold < 250) return;
    lastTold = now;
    lastPhase = p.phase;
    req.onProgress?.({ secondsLeft: null, paused: false, ...p });
  };
  const stopIfCancelled = () => {
    if (req.signal?.aborted) throw new VideoError('cancelled');
  };
  const j: Job = { req, env, sb, mood, needPcm: true, t0, say, stopIfCancelled };
  stopIfCancelled();

  // which way: WebCodecs when the browser can do the whole job, else the recorder
  const way = req.path ?? 'auto';
  const plan = way === 'recorder' ? null : await planCodecs(env, sb, mood !== 'none' || !!req.hello?.hasAudio).catch(() => null);
  if (!plan && way === 'webcodecs') throw new VideoError('unsupported');
  const picked = plan ? null : pickMime((m) => env.isTypeSupported(m));
  if (!plan && !picked) throw new VideoError('unsupported');

  // the recorder can only play the music through an audio context made in the dentist's tap; without one the film is silent (and the samples are not calculated)
  j.needPcm = !!plan || !!req.audio;
  const prepared = await prepare(j);
  try {
    if (!plan) return await recordLive(j, prepared, picked!);
    // Every way that fails is written down; the next way is tried. Only a cancel, or a picture that cannot be read, ends it at once.
    const tried: string[] = [];
    const failed = (name: string, e: unknown) => {
      if (isFinal(e) || req.signal?.aborted) throw e;
      tried.push(`${name}: ${errorText(e)}`);
    };
    try {
      return await encodeWithCodecs(j, prepared, plan);
    } catch (e) {
      failed('webcodecs', e);
    }
    // the hardware encoder went quiet or broke: once more with the software encoder
    const soft = await env.codecs!.videoConfig({ ...plan.video, hardwareAcceleration: 'prefer-software' }).catch(() => null);
    if (soft) {
      try {
        return await encodeWithCodecs(j, prepared, { ...plan, video: soft });
      } catch (e) {
        failed('software', e);
      }
    }
    // and if that fails too, the browser's recorder, when it has one
    const rec = pickMime((m) => env.isTypeSupported(m));
    if (rec && way !== 'webcodecs') {
      try {
        return await recordLive(j, prepared, rec);
      } catch (e) {
        failed('recorder', e);
      }
    }
    throw new VideoError('recorder_failed', tried.join('; ').slice(0, 600));
  } finally {
    prepared.hello?.dispose();
    prepared.renderer.dispose();
  }
}

/** A cancel and an unreadable picture are the same on every way, so they are not tried again. */
function isFinal(e: unknown): boolean {
  if (e instanceof VideoError) return e.code === 'cancelled' || e.code === 'picture_failed';
  return (e as Error | null)?.name === 'AbortError';
}

/** A browser error as one short line: its name and its message (no patient data is ever in one). */
function errorText(e: unknown): string {
  if (e instanceof CodecStall) return 'encoder stalled';
  const err = e as { name?: string; message?: string } | null;
  const name = err?.name && err.name !== 'Error' && err.name !== 'VideoError' ? err.name : '';
  const msg = typeof err?.message === 'string' && err.message ? err.message : String(e);
  return (name && !msg.startsWith(name) ? `${name}: ${msg}` : msg).slice(0, 200);
}

export { FPS };
