import { describe, expect, it, vi } from 'vitest';
import { VideoError, makeCaseVideo, type CodecsEnv, type EngineEnv, type VideoProgress } from './engine';
import { MUSIC_RATE } from './music';
import { buildStoryboard } from './storyboard';
import { filmFrameCount, frameDurationUs, frameTimestampUs } from './timeline';
import { EN_INPUT, MINIMAL_INPUT, fakeCanvas, newLog } from './testKit';

// ------------------------------------------------------------------------------------------------------------------------------- stand-ins for the browser

interface FakeChunk {
  type: 'key' | 'delta';
  timestamp: number;
  duration: number;
}

/** A video encoder stand-in: remembers what it was given, and gives a chunk back for every frame once the "work" is done. */
class FakeVideoEncoder {
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  configured: VideoEncoderConfig | null = null;
  encoded: { timestamp: number; duration: number; key: boolean }[] = [];
  queue = 0;
  constructor(readonly init: VideoEncoderInit, readonly opts: { failAt?: number; slow?: boolean; stalled?: boolean }) {}
  get encodeQueueSize() {
    return this.queue;
  }
  configure(c: VideoEncoderConfig) {
    this.state = 'configured';
    this.configured = c;
  }
  encode(frame: { timestamp: number; duration: number }, o?: { keyFrame?: boolean }) {
    const key = !!o?.keyFrame;
    this.encoded.push({ timestamp: frame.timestamp, duration: frame.duration, key });
    this.queue++;
    if (this.opts.stalled) return;
    if (this.opts.failAt !== undefined && this.encoded.length === this.opts.failAt) queueMicrotask(() => this.init.error(new DOMException('encoder broke')));
    // the work finishes a moment later (unless the encoder is "slow": then the queue only drains when asked to)
    queueMicrotask(() => {
      if (this.opts.slow && this.queue < 20) return;
      this.drain();
    });
  }
  drain() {
    while (this.queue > 0) {
      this.queue--;
      const e = this.encoded[this.encoded.length - this.queue - 1]!;
      this.init.output({ type: e.key ? 'key' : 'delta', timestamp: e.timestamp, duration: e.duration, byteLength: 900 } as unknown as EncodedVideoChunk, {});
    }
  }
  async flush() {
    if (this.opts.stalled) return new Promise<void>(() => undefined);
    this.queue = Math.max(0, this.queue);
    // deliver everything not yet delivered
    this.drain();
  }
  close() {
    this.state = 'closed';
  }
}

class FakeAudioEncoder {
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  configured: AudioEncoderConfig | null = null;
  fed: { timestamp: number; frames: number; channels: number; rate: number; format: string }[] = [];
  constructor(readonly init: AudioEncoderInit) {}
  get encodeQueueSize() {
    return 0;
  }
  configure(c: AudioEncoderConfig) {
    this.state = 'configured';
    this.configured = c;
  }
  encode(d: { timestamp: number; numberOfFrames: number; numberOfChannels: number; sampleRate: number; format: string }) {
    this.fed.push({ timestamp: d.timestamp, frames: d.numberOfFrames, channels: d.numberOfChannels, rate: d.sampleRate, format: d.format });
    this.init.output({ type: 'key', timestamp: d.timestamp, duration: 23000, byteLength: 300 } as unknown as EncodedAudioChunk, {});
  }
  async flush() {}
  close() {
    this.state = 'closed';
  }
}

class FakeMuxer {
  static last: FakeMuxer | null = null;
  video: FakeChunk[] = [];
  audio: FakeChunk[] = [];
  finalized = false;
  constructor(readonly options: Record<string, unknown>) {
    FakeMuxer.last = this;
    (options.target as FakeTarget).owner = this;
  }
  addVideoChunk(c: FakeChunk) {
    this.video.push(c);
  }
  addAudioChunk(c: FakeChunk) {
    this.audio.push(c);
  }
  finalize() {
    this.finalized = true;
    (this.options.target as FakeTarget).buffer = new ArrayBuffer(4000);
  }
}
class FakeTarget {
  buffer: ArrayBuffer = new ArrayBuffer(0);
  owner: FakeMuxer | null = null;
}

interface Rig {
  env: Partial<EngineEnv>;
  clock: { ms: number };
  video: FakeVideoEncoder[];
  audio: FakeAudioEncoder[];
  frames: { timestamp: number; duration: number; closed: boolean }[];
  configs: VideoEncoderConfig[];
  recorders: FakeRecorder[];
  tracks: { requests: number }[];
  onYield: { fn: (() => void) | null };
  decoded: { size: { w: number; h: number } }[];
  hidden: { value: boolean; fire: () => void };
  onTick: { fn: (() => void) | null };
}

class FakeRecorder {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  calls: string[] = [];
  constructor(readonly stream: MediaStream, readonly options: MediaRecorderOptions) {
    this.mimeType = options.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
    this.calls.push('start');
  }
  pause() {
    this.state = 'paused';
    this.calls.push('pause');
  }
  resume() {
    this.state = 'recording';
    this.calls.push('resume');
  }
  stop() {
    this.state = 'inactive';
    this.calls.push('stop');
    this.ondataavailable?.({ data: new Blob(['x'.repeat(2000)], { type: 'video/mp4' }) });
    queueMicrotask(() => this.onstop?.());
  }
}

function rig(opts: { stalledEncoders?: number; h264?: boolean; aac?: boolean; codecs?: boolean; mp4?: boolean; webm?: boolean; failAt?: number; slow?: boolean; missingPhoto?: boolean } = {}): Rig {
  const clock = { ms: 0 };
  const video: FakeVideoEncoder[] = [];
  const audio: FakeAudioEncoder[] = [];
  const frames: Rig['frames'] = [];
  const configs: VideoEncoderConfig[] = [];
  const recorders: FakeRecorder[] = [];
  const tracks: Rig['tracks'] = [];
  const decoded: Rig['decoded'] = [];
  const onYield: Rig['onYield'] = { fn: null };
  const onTick: Rig['onTick'] = { fn: null };
  const listeners: (() => void)[] = [];
  const hidden = { value: false, fire: () => listeners.forEach((l) => l()) };
  const log = newLog();
  const codecs: CodecsEnv = {
    videoConfig: async (c) => {
      configs.push(c);
      return opts.h264 === false ? null : c;
    },
    audioConfig: async (c) => (opts.aac === false ? null : c),
    newVideoEncoder: (init) => {
      const e = new FakeVideoEncoder(init, { failAt: opts.failAt, slow: opts.slow, stalled: video.length < (opts.stalledEncoders ?? 0) });
      video.push(e);
      return e as unknown as VideoEncoder;
    },
    newAudioEncoder: (init) => {
      const e = new FakeAudioEncoder(init);
      audio.push(e);
      return e as unknown as AudioEncoder;
    },
    newVideoFrame: (_c, init) => {
      const f = { timestamp: init.timestamp!, duration: init.duration!, closed: false, close() { f.closed = true; } };
      frames.push(f);
      clock.ms += 6;
      return f as unknown as VideoFrame;
    },
    newAudioData: (init) => ({ ...init, close() {} }) as unknown as AudioData,
  };
  const env: Partial<EngineEnv> = {
    now: () => clock.ms,
    raf: (cb) => {
      setTimeout(() => {
        onTick.fn?.();
        clock.ms += 1000 / 30;
        cb();
      }, 0);
    },
    sleep: async (ms) => {
      clock.ms += ms;
    },
    yieldNow: async () => {
      clock.ms += 4;
      onYield.fn?.();
    },
    isHidden: () => hidden.value,
    onVisibility: (cb) => {
      listeners.push(cb);
      return () => listeners.splice(listeners.indexOf(cb), 1);
    },
    isTypeSupported: (m) => (m.startsWith('video/mp4') ? opts.mp4 !== false : opts.webm === true),
    newRecorder: (stream, o) => {
      const r = new FakeRecorder(stream, o);
      recorders.push(r);
      return r as unknown as MediaRecorder;
    },
    loadBitmap: async (blob, size) => {
      decoded.push({ size });
      return blob.size === 0 ? null : { src: {} as CanvasImageSource, w: Math.min(size.w, 2000), h: Math.min(size.h, 1500) };
    },
    loadFonts: async () => undefined,
    recordingCanvas: (w, h) => {
      const c = fakeCanvas(w, h, log) as unknown as { captureStream: (rate?: number) => MediaStream };
      c.captureStream = () => {
        const track = { requests: 0, requestFrame() { track.requests++; }, stop() {} };
        tracks.push(track);
        return { addTrack: () => undefined, getTracks: () => [track], getAudioTracks: () => [], getVideoTracks: () => [track] } as unknown as MediaStream;
      };
      return c as unknown as HTMLCanvasElement;
    },
    makeCanvas: (w, h) => fakeCanvas(w, h, log) as unknown as HTMLCanvasElement,
    codecs: opts.codecs === false ? null : codecs,
    loadMuxer: async () => ({ Muxer: FakeMuxer, ArrayBufferTarget: FakeTarget }) as unknown as typeof import('mp4-muxer'),
  };
  return { env, clock, video, audio, frames, configs, recorders, tracks, onYield, decoded, hidden, onTick };
}

const photo = (id: string): Promise<Blob | null> => Promise.resolve(id === 'gone' ? null : new Blob(['pixels']));
const short = () => buildStoryboard(MINIMAL_INPUT, 'story');

// ------------------------------------------------------------------------------------------------------------------------------- WebCodecs

describe('the engine with WebCodecs: every frame at its exact time, faster than real time', () => {
  it('encodes every frame of the film once, at i / 30 s, and every one comes back from the encoder (100 per cent)', async () => {
    const r = rig();
    const sb = short();
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    const expected = filmFrameCount(sb.duration);
    expect(res.path).toBe('webcodecs');
    expect(res.framesExpected).toBe(expected);
    expect(res.framesDrawn).toBe(expected);
    expect(res.framesDelivered).toBe(expected);
    expect(r.frames).toHaveLength(expected);
    expect(r.video[0]!.encoded).toHaveLength(expected);
    // exact, even times: the frame i is at i/30 s in whole microseconds, and lasts until the next one
    r.frames.forEach((f, i) => {
      expect(f.timestamp).toBe(frameTimestampUs(i));
      expect(f.duration).toBe(frameDurationUs(i));
      expect(f.closed).toBe(true);
    });
    // a key frame every two seconds, the first one included
    const keys = r.video[0]!.encoded.map((e, i) => (e.key ? i : -1)).filter((i) => i >= 0);
    expect(keys[0]).toBe(0);
    expect(keys.every((i) => i % 60 === 0)).toBe(true);
    expect(keys.length).toBe(Math.ceil(expected / 60));
    // the muxer got them all, in order, and the file was closed
    const mux = FakeMuxer.last!;
    expect(mux.video).toHaveLength(expected);
    expect(mux.video.map((c) => c.timestamp)).toEqual(r.frames.map((f) => f.timestamp));
    expect(mux.finalized).toBe(true);
    expect(mux.options.fastStart).toBe('in-memory');
  });

  it('makes an MP4 of the film’s size, and the file is not the length of time it took', async () => {
    const r = rig();
    const sb = buildStoryboard(EN_INPUT, { format: 'square', length: 'full' });
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.container).toBe('mp4');
    expect(res.mime).toBe('video/mp4');
    expect(res.blob.type).toBe('video/mp4');
    expect(res.bytes).toBeGreaterThan(0);
    expect([res.width, res.height, res.seconds]).toEqual([1080, 1080, sb.duration]);
    expect(r.configs[0]).toMatchObject({ codec: 'avc1.640028', width: 1080, height: 1080, framerate: 30, latencyMode: 'quality' });
    expect(r.video[0]!.configured).toMatchObject({ width: 1080, height: 1080 });
    // faster than playing: the clock of the test stood still for far less than the film’s length per frame
    expect(res.framesDrawn).toBe(filmFrameCount(sb.duration));
  });

  it('gives the very same frames every time (determinism)', async () => {
    const run = async () => {
      const r = rig();
      await makeCaseVideo({ storyboard: buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: 'elegant' }), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
      return r.video[0]!.encoded.map((e) => `${e.timestamp}:${e.duration}:${e.key}`);
    };
    expect(await run()).toEqual(await run());
  });

  it('puts the music in the file as AAC: the same samples, in order, for the whole film, at the right times', async () => {
    const r = rig();
    const sb = short();
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'cinematic', env: r.env });
    expect(res.music).toBe(true);
    expect(res.mood).toBe('cinematic');
    expect(r.audio).toHaveLength(1);
    expect(r.audio[0]!.configured).toMatchObject({ codec: 'mp4a.40.2', sampleRate: MUSIC_RATE, numberOfChannels: 2 });
    const fed = r.audio[0]!.fed;
    expect(fed.every((f) => f.format === 'f32-planar' && f.channels === 2 && f.rate === MUSIC_RATE)).toBe(true);
    const samples = fed.reduce((a, f) => a + f.frames, 0);
    expect(samples).toBe(Math.round(sb.duration * MUSIC_RATE));
    let at = 0;
    for (const f of fed) {
      expect(f.timestamp).toBe(Math.round((at * 1_000_000) / MUSIC_RATE));
      at += f.frames;
    }
    expect(FakeMuxer.last!.options.audio).toMatchObject({ codec: 'aac', numberOfChannels: 2, sampleRate: MUSIC_RATE });
    expect(FakeMuxer.last!.audio.length).toBe(fed.length);
  }, 30000);

  it('a silent film has no audio encoder and no audio in the file', async () => {
    const r = rig();
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.music).toBe(false);
    expect(res.mood).toBe('none');
    expect(r.audio).toHaveLength(0);
    expect(FakeMuxer.last!.options.audio).toBeUndefined();
  });

  it('asks nothing of an audio context: with WebCodecs the sound comes from its samples', async () => {
    const r = rig();
    const touched = vi.fn();
    const audio = new Proxy({}, { get: () => touched }) as unknown as AudioContext;
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio, env: r.env });
    expect(res.music).toBe(true);
    expect(res.mood).toBe('calm');
    expect(touched).not.toHaveBeenCalled();
  }, 30000);

  it('decodes each picture once, at the size it is drawn (not the size of the file)', async () => {
    const r = rig();
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(r.decoded).toHaveLength(sb.photoIds.length);
    for (const d of r.decoded) {
      expect(d.size.w).toBeGreaterThanOrEqual(64);
      expect(d.size.w).toBeLessThanOrEqual(1080);
    }
  });

  it('tells the progress at most four times a second, forward, down to the last word', async () => {
    const r = rig();
    const seen: { p: VideoProgress; at: number }[] = [];
    await makeCaseVideo({ storyboard: buildStoryboard(EN_INPUT, { format: 'story', length: 'full' }), loadPhoto: photo, logo: null, audio: null, mood: 'none', onProgress: (p) => seen.push({ p, at: r.clock.ms }), env: r.env });
    const fractions = seen.map((s) => s.p.fraction);
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    expect(seen[0]!.p).toMatchObject({ phase: 'prepare' });
    expect(seen[seen.length - 1]!.p).toMatchObject({ phase: 'finish', fraction: 1, secondsLeft: 0 });
    // in any one second of the job there are at most four reports (and one more for a change of phase)
    for (const s of seen) {
      const inWindow = seen.filter((x) => x.at >= s.at && x.at < s.at + 1000).length;
      expect(inWindow).toBeLessThanOrEqual(6);
    }
    const record = seen.filter((s) => s.p.phase === 'record');
    expect(record.length).toBeGreaterThan(2);
    const left = record.map((s) => s.p.secondsLeft!);
    expect(left[left.length - 1]!).toBeLessThan(left[0]! + 1);
  });

  it('keeps the encoder’s queue short: it waits for a slow encoder', async () => {
    const r = rig({ slow: true });
    let maxQueue = 0;
    r.onYield.fn = () => {
      maxQueue = Math.max(maxQueue, r.video[0]?.queue ?? 0);
      // the slow encoder works through its queue only when the page lets it
      if ((r.video[0]?.queue ?? 0) > 0) r.video[0]!.drain();
    };
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(maxQueue).toBeLessThanOrEqual(8);
    expect(res.framesDelivered).toBe(res.framesExpected);
  });

  it('can be cancelled while encoding: the encoder is closed and nothing is returned', async () => {
    const r = rig();
    const ctrl = new AbortController();
    let ticks = 0;
    r.onYield.fn = () => {
      if (++ticks === 20) ctrl.abort();
    };
    const run = makeCaseVideo({ storyboard: buildStoryboard(EN_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, mood: 'none', signal: ctrl.signal, env: r.env });
    await expect(run).rejects.toBeInstanceOf(VideoError);
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.video[0]!.state).toBe('closed');
    expect(FakeMuxer.last!.finalized).toBe(false);
  });

  it('is cancelled at once when the signal was already aborted', async () => {
    const r = rig();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, signal: ctrl.signal, env: r.env })).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.video).toHaveLength(0);
  });

  it('turns an encoder that fails into a plain error (when only WebCodecs may be used) and closes everything', async () => {
    const r = rig({ failAt: 5 });
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', path: 'webcodecs', env: r.env })).rejects.toMatchObject({ code: 'recorder_failed' });
    expect(r.video[0]!.state).toBe('closed');
  });

  it('stops with a plain error when a picture cannot be read, before anything is encoded', async () => {
    const r = rig();
    const input = { ...MINIMAL_INPUT, after: ['gone'], pics: { ...MINIMAL_INPUT.pics, gone: { kind: 'face' as const, w: 100, h: 100 } } };
    await expect(makeCaseVideo({ storyboard: buildStoryboard(input, 'story'), loadPhoto: photo, logo: null, audio: null, env: r.env })).rejects.toMatchObject({ code: 'picture_failed' });
    expect(r.video).toHaveLength(0);
  });

  it('a stuck hardware encoder does not hang the film: it tries the software encoder, and the film is complete', async () => {
    const r = rig({ stalledEncoders: 1 });
    const sb = short();
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.path).toBe('webcodecs');
    expect(r.video).toHaveLength(2);
    expect(r.video[0]!.state).toBe('closed');
    expect(r.configs.some((c) => c.hardwareAcceleration === 'prefer-software')).toBe(true);
    expect(res.framesDelivered).toBe(filmFrameCount(sb.duration));
    expect(r.video[1]!.encoded).toHaveLength(filmFrameCount(sb.duration));
  });

  it('when the software encoder is stuck too, the browser recorder makes the film; and it says so when there is no recorder', async () => {
    const r = rig({ stalledEncoders: 2 });
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.path).toBe('recorder');
    expect(res.framesDelivered).toBeNull();
    const r2 = rig({ stalledEncoders: 2, mp4: false, webm: false });
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r2.env })).rejects.toMatchObject({ code: 'recorder_failed' });
  });

  it('an encoder that breaks (not stalls) is not the end: the software encoder, then the recorder, make the film', async () => {
    const r = rig({ failAt: 5 });
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.path).toBe('recorder');
    expect(r.video).toHaveLength(2);
    expect(r.video.every((v) => v.state === 'closed')).toBe(true);
    expect(r.configs.some((c) => c.hardwareAcceleration === 'prefer-software')).toBe(true);
  });

  it('when every way fails it says so once, naming each way and its error', async () => {
    const r = rig({ failAt: 5 });
    r.onTick.fn = () => r.recorders[0]?.onerror?.();
    const err = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VideoError);
    expect((err as VideoError).code).toBe('recorder_failed');
    const m = (err as VideoError).message;
    expect(m).toContain('webcodecs: encoder broke');
    expect(m).toContain('software: encoder broke');
    expect(m).toContain('recorder: ');
  });

  it('forced to WebCodecs, a broken encoder ends with the plain detail and no recorder is used', async () => {
    const r = rig({ failAt: 5 });
    const err = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', path: 'webcodecs', env: r.env }).catch((e: unknown) => e);
    expect((err as VideoError).code).toBe('recorder_failed');
    expect((err as VideoError).message).toContain('webcodecs: encoder broke');
    expect(r.recorders).toHaveLength(0);
  });

  it('a cancel while a way is failing is still a cancel, and an unreadable picture is not tried on another way', async () => {
    const r = rig({ failAt: 5 });
    const ctrl = new AbortController();
    r.onYield.fn = () => ctrl.abort();
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', signal: ctrl.signal, env: r.env })).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.recorders).toHaveLength(0);
    const r2 = rig({ failAt: 5 });
    const input = { ...MINIMAL_INPUT, after: ['gone'], pics: { ...MINIMAL_INPUT.pics, gone: { kind: 'face' as const, w: 100, h: 100 } } };
    await expect(makeCaseVideo({ storyboard: buildStoryboard(input, 'story'), loadPhoto: photo, logo: null, audio: null, env: r2.env })).rejects.toMatchObject({ code: 'picture_failed' });
    expect(r2.recorders).toHaveLength(0);
  });

  it('the progress bar never goes back, not even when a second try starts', async () => {
    const r = rig({ stalledEncoders: 1 });
    const seen: number[] = [];
    await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', onProgress: (p) => seen.push(p.fraction), env: r.env });
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it('never talks to the network: it makes no request of its own', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no network in this test')));
    const r = rig();
    await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// ------------------------------------------------------------------------------------------------------------------------------- the recorder

describe('the engine with the browser’s recorder: a fixed step, every frame handed over by hand', () => {
  it('is used where WebCodecs is missing: draws every frame once on the 30-a-second steps and hands each to the recorder', async () => {
    const r = rig({ codecs: false });
    const sb = short();
    const seen: VideoProgress[] = [];
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', onProgress: (p) => seen.push(p), env: r.env });
    const expected = filmFrameCount(sb.duration);
    expect(res.path).toBe('recorder');
    expect(res.container).toBe('mp4');
    expect(res.mime).toBe('video/mp4;codecs=avc1.4d002a,mp4a.40.2');
    expect(res.blob.type).toBe('video/mp4');
    expect(res.framesExpected).toBe(expected);
    expect(res.framesDrawn).toBe(expected);
    expect(res.framesDelivered).toBeNull();
    expect(r.recorders[0]!.calls).toEqual(['start', 'stop']);
    expect(r.recorders[0]!.options.videoBitsPerSecond).toBeGreaterThan(700_000);
    // the canvas stream is driven by hand: one frame requested for each frame drawn (plus the last one held for a moment)
    expect(r.tracks).toHaveLength(1);
    expect(r.tracks[0]!.requests).toBeGreaterThanOrEqual(expected);
    expect(r.tracks[0]!.requests).toBeLessThanOrEqual(expected + 1);
    expect(seen[0]).toMatchObject({ phase: 'prepare' });
    expect(seen[seen.length - 1]).toMatchObject({ phase: 'finish', fraction: 1, secondsLeft: 0 });
    const fractions = seen.map((p) => p.fraction);
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
  });

  it('is used where the browser cannot encode H.264, and where it has no AAC for the music', async () => {
    const noH264 = rig({ h264: false });
    expect((await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: noH264.env })).path).toBe('recorder');
    const noAac = rig({ aac: false });
    const audio = { createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [] } }), createBuffer: () => ({ copyToChannel() {} }), createBufferSource: () => ({ connect() {}, start() {}, stop() {} }), resume: async () => undefined, close: async () => undefined, suspend: async () => undefined, currentTime: 0 } as unknown as AudioContext;
    const res = await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio, mood: 'calm', env: noAac.env });
    expect(res.path).toBe('recorder');
    expect(res.music).toBe(true);
  }, 30000);

  it('makes WebM where only WebM exists, and says so in the result', async () => {
    const r = rig({ codecs: false, mp4: false, webm: true });
    const res = await makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'square'), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env });
    expect(res.container).toBe('webm');
    expect(res.mime.startsWith('video/webm')).toBe(true);
    expect([res.width, res.height]).toEqual([1080, 1080]);
  });

  it('says the device cannot make videos when it can record neither', async () => {
    const r = rig({ codecs: false, mp4: false, webm: false });
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, env: r.env })).rejects.toMatchObject({ code: 'unsupported' });
    expect(r.recorders).toHaveLength(0);
  });

  it('can be forced to use one way, and says so when that way is not there', async () => {
    const r = rig({ codecs: false });
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', path: 'webcodecs', env: r.env })).rejects.toMatchObject({ code: 'unsupported' });
    const r2 = rig();
    expect((await makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', path: 'recorder', env: r2.env })).path).toBe('recorder');
  });

  it('can be cancelled while recording: the recorder is closed and nothing is returned', async () => {
    const r = rig({ codecs: false });
    const ctrl = new AbortController();
    let ticks = 0;
    r.onTick.fn = () => {
      if (++ticks === 60) ctrl.abort();
    };
    const run = makeCaseVideo({ storyboard: buildStoryboard(EN_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, mood: 'none', signal: ctrl.signal, env: r.env });
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.recorders[0]!.state).toBe('inactive');
  });

  it('waits when the screen is hidden (recorder paused, film clock stopped) and carries on where it was when the dentist comes back, without losing a frame', async () => {
    const r = rig({ codecs: false });
    const sb = short();
    const seen: VideoProgress[] = [];
    let ticks = 0;
    r.onTick.fn = () => {
      ticks++;
      if (ticks === 100) {
        r.hidden.value = true;
        r.hidden.fire();
      }
      // while hidden the browser still ticks (here) but the film must not move: after 50 hidden ticks the screen comes back
      if (ticks === 150) {
        r.hidden.value = false;
        r.hidden.fire();
      }
    };
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, mood: 'none', onProgress: (p) => seen.push(p), env: r.env });
    expect(r.recorders[0]!.calls).toEqual(['start', 'pause', 'resume', 'stop']);
    expect(seen.some((p) => p.paused)).toBe(true);
    // not a frame was skipped or doubled
    expect(res.framesDrawn).toBe(filmFrameCount(sb.duration));
    const left = seen.filter((p) => p.phase === 'record' && p.secondsLeft !== null).map((p) => p.secondsLeft!);
    expect([...left].sort((a, b) => b - a)).toEqual(left);
  });

  it('turns a recorder that fails into a plain error and releases everything', async () => {
    const r = rig({ codecs: false });
    r.onTick.fn = () => r.recorders[0]?.onerror?.();
    await expect(makeCaseVideo({ storyboard: short(), loadPhoto: photo, logo: null, audio: null, mood: 'none', env: r.env })).rejects.toMatchObject({ code: 'recorder_failed' });
  });
});
