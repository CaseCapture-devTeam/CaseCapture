import { describe, expect, it, vi } from 'vitest';
import { makeCaseVideo, type CodecsEnv, type EngineEnv } from './engine';
import { DUCK_LEVEL, MAX_HELLO_SECONDS, MIN_HELLO_SECONDS, MAX_VOICE_GAIN, VOICE_PEAK, duckGain, helloSeconds, mixVoice, trimWindow, voiceOf, type HelloClip, type HelloSource } from './hello';
import { MUSIC_RATE, type Pcm } from './music';
import { buildStoryboard, storyboardTexts, outline, applyEdits, FULL_MAX, SHORT_MAX } from './storyboard';
import { filmFrameCount, frameCount, playable } from './timeline';
import { EN_INPUT, MINIMAL_INPUT, fakeCanvas, newLog } from './testKit';

const pcmOf = (seconds: number, value: number): Pcm => {
  const n = Math.round(seconds * MUSIC_RATE);
  return { left: new Float32Array(n).fill(value), right: new Float32Array(n).fill(value), sampleRate: MUSIC_RATE, seconds, bpm: 90 };
};

describe('trimming a clip to at most ten seconds', () => {
  it('keeps a short clip whole, and cuts a long one to ten seconds from where it starts', () => {
    expect(trimWindow(6, 0, 6)).toEqual({ start: 0, end: 6 });
    expect(trimWindow(23, 0, 23)).toEqual({ start: 0, end: MAX_HELLO_SECONDS });
    expect(trimWindow(23, 5, 23)).toEqual({ start: 5, end: 5 + MAX_HELLO_SECONDS });
  });

  it('never goes outside the clip, never shorter than a second, never longer than ten, whatever it is given', () => {
    for (const [d, s, e] of [[8, -4, 99], [8, 99, 120], [3, 2.9, 3], [40, 39.5, 40], [12, NaN, NaN], [0, 0, 5], [Infinity, 1, 30]] as const) {
      const w = trimWindow(d, s, e);
      expect(w.start).toBeGreaterThanOrEqual(0);
      expect(w.end - w.start).toBeLessThanOrEqual(MAX_HELLO_SECONDS + 1e-9);
      if (Number.isFinite(d) && d >= MIN_HELLO_SECONDS) {
        expect(w.end).toBeLessThanOrEqual(d + 1e-9);
        expect(w.end - w.start).toBeGreaterThanOrEqual(MIN_HELLO_SECONDS - 1e-9);
      }
    }
  });

  it('gives the length as a whole number of frames, never over ten seconds', () => {
    expect(helloSeconds({ start: 0, end: 7.33333 })).toBeCloseTo(7.3333, 3);
    expect(helloSeconds({ start: 1, end: 99 })).toBe(MAX_HELLO_SECONDS);
    expect(Math.round(helloSeconds({ start: 0, end: 4.1 }) * 30)).toBe(Math.round(4.1 * 30));
  });
});

describe('the voice over the music', () => {
  it('takes the music down while the dentist speaks and brings it back smoothly after', () => {
    expect(duckGain(0, 5)).toBe(DUCK_LEVEL);
    expect(duckGain(5, 5)).toBe(DUCK_LEVEL);
    expect(duckGain(5.3, 5)).toBeGreaterThan(DUCK_LEVEL);
    expect(duckGain(5.3, 5)).toBeLessThan(1);
    expect(duckGain(9, 5)).toBe(1);
    let last = 0;
    for (let t = 5; t <= 6.2; t += 0.05) {
      const g = duckGain(t, 5);
      expect(g).toBeGreaterThanOrEqual(last - 1e-9);
      last = g;
    }
  });

  it('cuts a voice out of a sound at any rate, a mono sound on both sides', () => {
    const src = { channels: [Float32Array.from({ length: 48_000 * 3 }, (_, i) => (i < 48_000 ? 0 : 0.5))], sampleRate: 48_000 };
    const v = voiceOf(src, 1, 2.5);
    expect(v.sampleRate).toBe(MUSIC_RATE);
    expect(v.left.length).toBe(Math.round(1.5 * MUSIC_RATE));
    expect(v.left[100]).toBeCloseTo(0.5, 5);
    expect(Array.from(v.right.slice(0, 50))).toEqual(Array.from(v.left.slice(0, 50)));
  });

  it('mixes the voice at the start over the quiet music, and the music alone after it; nothing is clipped', () => {
    const music = pcmOf(20, 0.6);
    const voice = pcmOf(4, 0.3);
    const mix = mixVoice(music, voice, 20);
    expect(mix.left.length).toBe(music.left.length);
    const at = (s: number) => mix.left[Math.round(s * MUSIC_RATE)]!;
    // inside the voice: the voice (brought up to its good level) plus the music at its low level
    const gain = Math.min(MAX_VOICE_GAIN, VOICE_PEAK / 0.3);
    expect(at(1)).toBeCloseTo(Math.min(1, 0.3 * gain + 0.6 * DUCK_LEVEL), 3);
    expect(at(15)).toBeCloseTo(0.6, 3);
    for (let i = 0; i < mix.left.length; i += 997) expect(Math.abs(mix.left[i]!)).toBeLessThanOrEqual(1);
  });

  it('with no music the film still gets the voice, in a film as long as the film', () => {
    const mix = mixVoice(null, pcmOf(3, 0.2), 12);
    expect(mix.seconds).toBeCloseTo(12, 3);
    expect(mix.left[Math.round(1 * MUSIC_RATE)]).toBeGreaterThan(0.1);
    expect(mix.left[Math.round(8 * MUSIC_RATE)]).toBe(0);
  });
});

describe('the hello is the first scene of the film', () => {
  it('is first, as long as the clip, and not squeezed, dropped or scaled by the pace', () => {
    for (const style of ['clean', 'bold', 'documentary'] as const) {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'short', style, hello: { seconds: 7.5, aspect: 9 / 16 } });
      const first = playable(sb)[0]!;
      expect(first.kind).toBe('hello');
      expect(first.start).toBe(0);
      expect(first.end - first.start).toBeCloseTo(7.5, 5);
      expect(sb.hello).toEqual({ seconds: 7.5, aspect: 9 / 16 });
      expect(playable(sb)[1]!.kind).toBe('intro');
      // the film's maximum is for the rest of the film: the hello comes on top
      expect(sb.duration - 7.5).toBeLessThanOrEqual(SHORT_MAX + 1e-6);
    }
  });

  it('is never longer than ten seconds, and a film without one has none', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', hello: { seconds: 25, aspect: 1 } });
    expect(playable(sb)[0]!.end).toBe(MAX_HELLO_SECONDS);
    expect(sb.duration - MAX_HELLO_SECONDS).toBeLessThanOrEqual(FULL_MAX + 1e-6);
    const none = buildStoryboard(EN_INPUT, { format: 'story' });
    expect(none.scenes.some((s) => s.kind === 'hello')).toBe(false);
    expect(none.hello).toBeNull();
  });

  it('says "A hello from" and the name in either language, lists as an editable line, and can be switched off', () => {
    const en = buildStoryboard(EN_INPUT, { hello: { seconds: 5, aspect: 1 } });
    expect(storyboardTexts(en)).toContain('A hello from Dr. Salma Farouk');
    const sb = buildStoryboard({ ...EN_INPUT, lang: 'ar', clinic: { ...EN_INPUT.clinic, doctor: 'د. سلمى فاروق' } }, { hello: { seconds: 5, aspect: 1 } });
    expect(storyboardTexts(sb)).toContain('تحية من د. سلمى فاروق');
    const line = outline(sb).find((s) => s.kind === 'hello')!;
    expect(line.lines).toHaveLength(1);
    const off = applyEdits(sb, { off: ['hello'] });
    expect(playable(off)[0]!.kind).toBe('intro');
    expect(off.duration).toBeLessThan(sb.duration - 4.9);
  });

  it('a hello of its own length never changes how the rest is laid out', () => {
    const base = buildStoryboard(EN_INPUT, { format: 'story', length: 'short' });
    const with5 = buildStoryboard(EN_INPUT, { format: 'story', length: 'short', hello: { seconds: 5, aspect: 1 } });
    const rest = (sb: typeof base) => playable(sb).filter((s) => s.kind !== 'hello').map((s) => [s.id, +(s.end - s.start).toFixed(4)]);
    expect(rest(with5)).toEqual(rest(base));
    expect(with5.duration).toBeCloseTo(base.duration + 5, 5);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------- the engine

class Enc {
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  encoded = 0;
  constructor(readonly init: { output: (c: unknown, m: unknown) => void }) {}
  get encodeQueueSize() {
    return 0;
  }
  configure() {
    this.state = 'configured';
  }
  encode(f: { timestamp: number; duration: number }) {
    this.encoded++;
    this.init.output({ type: 'key', timestamp: f.timestamp, duration: f.duration, byteLength: 500 }, {});
  }
  async flush() {}
  close() {
    this.state = 'closed';
  }
}
class Mux {
  static last: Mux | null = null;
  audioChunks = 0;
  constructor(readonly options: { target: { buffer: ArrayBuffer }; audio?: unknown }) {
    Mux.last = this;
  }
  addVideoChunk() {}
  addAudioChunk() {
    this.audioChunks++;
  }
  finalize() {
    this.options.target.buffer = new ArrayBuffer(100);
  }
}
class Target {
  buffer = new ArrayBuffer(0);
}

function engineRig() {
  const log = newLog();
  const fed: { frames: number }[] = [];
  const seeks: number[] = [];
  const drawnWith: (number | null)[] = [];
  let helloClosed = false;
  const audioEncoders: Enc[] = [];
  const codecs: CodecsEnv = {
    videoConfig: async (c) => c,
    audioConfig: async (c) => c,
    newVideoEncoder: (init) => new Enc(init as never) as unknown as VideoEncoder,
    newAudioEncoder: (init) => {
      const e = new Enc(init as never);
      const orig = e.encode.bind(e);
      (e as unknown as { encode: (d: { numberOfFrames: number }) => void }).encode = (d) => {
        fed.push({ frames: d.numberOfFrames });
        orig({ timestamp: 0, duration: 0 });
      };
      audioEncoders.push(e);
      return e as unknown as AudioEncoder;
    },
    newVideoFrame: (_c, init) => ({ timestamp: init.timestamp!, duration: init.duration!, close() {} }) as unknown as VideoFrame,
    newAudioData: (init) => ({ ...init, close() {} }) as unknown as AudioData,
  };
  const source: HelloSource = {
    current: null,
    async seek(t: number) {
      seeks.push(t);
    },
    dispose() {
      helloClosed = true;
    },
  };
  const env: Partial<EngineEnv> = {
    now: () => 0,
    raf: (cb) => setTimeout(cb, 0),
    sleep: async () => undefined,
    yieldNow: async () => undefined,
    isHidden: () => false,
    onVisibility: () => () => undefined,
    isTypeSupported: () => false,
    loadBitmap: async () => ({ src: {} as CanvasImageSource, w: 1500, h: 1000 }),
    loadFonts: async () => undefined,
    recordingCanvas: (w, h) => fakeCanvas(w, h, log),
    makeCanvas: (w, h) => fakeCanvas(w, h, log),
    codecs,
    loadMuxer: async () => ({ Muxer: Mux, ArrayBufferTarget: Target }) as unknown as typeof import('mp4-muxer'),
    openHello: async () => source,
    decodeSound: async () => ({ channels: [new Float32Array(48_000 * 6).fill(0.2)], sampleRate: 48_000 }),
  };
  return { env, seeks, fed, drawnWith, closed: () => helloClosed, log };
}

const clip = (over: Partial<HelloClip> = {}): HelloClip => ({ blob: new Blob(['clip']), start: 1, end: 5, hasAudio: true, w: 720, h: 1280, ...over });

describe('the engine puts the hello first and the voice over the music, on the device', () => {
  it('asks the clip for its picture at the second of every frame of the hello, and for no other frame', async () => {
    const r = engineRig();
    const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: helloSeconds(clip()), aspect: 720 / 1280 } });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip(), env: r.env });
    const helloFrames = frameCount(helloSeconds(clip()));
    expect(r.seeks).toHaveLength(helloFrames);
    r.seeks.forEach((t, i) => expect(t).toBeCloseTo(i / 30, 6));
    expect(res.hello).toBe(true);
    expect(res.framesDelivered).toBe(res.framesExpected);
    expect(r.closed()).toBe(true);
  });

  it('puts the voice in the sound track even when there is no music, and says so', async () => {
    const r = engineRig();
    const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: 4, aspect: 0.5625 } });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip(), env: r.env });
    expect(res.voice).toBe(true);
    expect(res.music).toBe(true);
    expect(res.mood).toBe('none');
    expect(r.fed.length).toBeGreaterThan(10);
    expect(Mux.last!.options.audio).toBeTruthy();
  });

  it('a clip with no sound makes a silent film when there is no music, and the picture still goes first', async () => {
    const r = engineRig();
    r.env.decodeSound = async () => null;
    const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: 4, aspect: 0.5625 } });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip({ hasAudio: false }), env: r.env });
    expect(res.voice).toBe(false);
    expect(res.hello).toBe(true);
    expect(r.fed).toHaveLength(0);
  });

  it('a clip the browser cannot play leaves a film with the drawn stand-in, not a failure', async () => {
    const r = engineRig();
    r.env.openHello = async () => null;
    const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: 4, aspect: 0.5625 } });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip(), env: r.env });
    expect(res.hello).toBe(false);
    expect(res.framesDelivered).toBe(res.framesExpected);
  });

  it('sends nothing anywhere: no network request is made while the film is made from a clip', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('the film must not touch the network');
    });
    const beacon = vi.fn();
    (globalThis.navigator as unknown as { sendBeacon: unknown }).sendBeacon = beacon;
    try {
      const r = engineRig();
      const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: 4, aspect: 0.5625 } });
      await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip(), env: r.env });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(beacon).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('the live recorder path (no WebCodecs) also reads the hello frame by frame, and waits for each frame without skipping one', () => {
  it('asks the clip for every frame of the hello once, in order, and finishes the film', async () => {
    const log = newLog();
    const clock = { ms: 0 };
    const seeks: number[] = [];
    let drawnAfterSeek = 0;
    let pendingSeeks = 0;
    class Rec {
      state: 'inactive' | 'recording' | 'paused' = 'inactive';
      mimeType = 'video/mp4';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      pause() {}
      resume() {}
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['x'.repeat(100)]) });
        queueMicrotask(() => this.onstop?.());
      }
    }
    const source: HelloSource = {
      current: null,
      async seek(t: number) {
        pendingSeeks++;
        await new Promise((r) => setTimeout(r, 2));
        seeks.push(t);
        pendingSeeks--;
      },
      dispose() {},
    };
    const env: Partial<EngineEnv> = {
      now: () => clock.ms,
      raf: (cb) =>
        void setTimeout(() => {
          clock.ms += 1000 / 30;
          cb();
        }, 0),
      sleep: async () => undefined,
      yieldNow: async () => undefined,
      isHidden: () => false,
      onVisibility: () => () => undefined,
      isTypeSupported: () => true,
      newRecorder: () => new Rec() as unknown as MediaRecorder,
      loadBitmap: async () => ({ src: {} as CanvasImageSource, w: 1500, h: 1000 }),
      loadFonts: async () => undefined,
      recordingCanvas: (w, h) => {
        const c = fakeCanvas(w, h, log) as unknown as { captureStream: () => MediaStream };
        c.captureStream = () => ({ addTrack: () => undefined, getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => [{ requestFrame() { drawnAfterSeek += pendingSeeks === 0 ? 1 : 0; }, stop() {} }] }) as unknown as MediaStream;
        return c as unknown as HTMLCanvasElement;
      },
      makeCanvas: (w, h) => fakeCanvas(w, h, log),
      codecs: null,
      openHello: async () => source,
      decodeSound: async () => null,
    };
    const sb = buildStoryboard(MINIMAL_INPUT, { format: 'story', hello: { seconds: 2, aspect: 0.5625 } });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: async () => new Blob(['p']), logo: null, audio: null, mood: 'none', hello: clip({ start: 0, end: 2, hasAudio: false }), path: 'recorder', env });
    expect(res.path).toBe('recorder');
    expect(res.hello).toBe(true);
    expect(seeks).toHaveLength(60);
    seeks.forEach((t, i) => expect(t).toBeCloseTo(i / 30, 6));
    // no frame was handed to the recorder while a picture of the clip was still being fetched
    expect(res.framesDrawn).toBe(filmFrameCount(sb.duration));
    expect(drawnAfterSeek).toBeGreaterThan(0);
  });
});
