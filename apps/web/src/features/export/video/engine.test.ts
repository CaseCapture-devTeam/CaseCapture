import { describe, expect, it, vi } from 'vitest';
import { VideoError, makeCaseVideo, type EngineEnv, type VideoProgress } from './engine';
import { buildStoryboard } from './storyboard';
import { EN_INPUT, MINIMAL_INPUT, fakeCanvas, fakeStream } from './testKit';

/** A recorder stand-in: remembers what it was told, and gives one small piece of "video" when it stops. */
class FakeRecorder {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  calls: string[] = [];
  constructor(
    readonly stream: MediaStream,
    readonly options: MediaRecorderOptions,
  ) {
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

interface Rig {
  env: Partial<EngineEnv>;
  recorders: FakeRecorder[];
  clock: { ms: number };
  hidden: { value: boolean; fire: () => void };
  /** Called on every animation tick, before the clock moves. */
  onTick: { fn: (() => void) | null };
}

function rig(opts: { mp4?: boolean; webm?: boolean; missingPhoto?: string } = {}): Rig {
  const recorders: FakeRecorder[] = [];
  const clock = { ms: 0 };
  const listeners: (() => void)[] = [];
  const hidden = { value: false, fire: () => listeners.forEach((l) => l()) };
  const onTick: Rig['onTick'] = { fn: null };
  const env: Partial<EngineEnv> = {
    now: () => clock.ms,
    raf: (cb) => {
      setTimeout(() => {
        onTick.fn?.();
        clock.ms += 1000 / 30;
        cb();
      }, 0);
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
    loadBitmap: async (blob) => (blob.size === 0 ? null : { src: {} as CanvasImageSource, w: 800, h: 600 }),
    loadFonts: async () => undefined,
    recordingCanvas: (w, h) => fakeCanvas(w, h),
    makeCanvas: (w, h) => fakeCanvas(w, h) as unknown as HTMLCanvasElement,
  };
  return { env, recorders, clock, hidden, onTick };
}

const photo = (id: string): Promise<Blob | null> => Promise.resolve(id === 'gone' ? null : new Blob(['pixels']));

describe('the engine: making the film on the device', () => {
  it('draws the whole film in real time, records it as MP4 and hands back the file', async () => {
    const r = rig();
    const sb = buildStoryboard(MINIMAL_INPUT, 'story');
    const seen: VideoProgress[] = [];
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, onProgress: (p) => seen.push(p), env: r.env });
    expect(res.container).toBe('mp4');
    expect(res.mime).toBe('video/mp4;codecs=avc1.4d002a,mp4a.40.2');
    expect(res.blob.type).toBe('video/mp4');
    expect(res.bytes).toBeGreaterThan(0);
    expect([res.width, res.height, res.seconds]).toEqual([1080, 1920, sb.duration]);
    expect(res.music).toBe(false);
    // about 30 frames for every second of film
    expect(res.framesDrawn).toBeGreaterThan(sb.duration * 25);
    expect(res.framesDrawn).toBeLessThan(sb.duration * 31);
    expect(r.recorders[0]!.calls).toEqual(['start', 'stop']);
    expect(r.recorders[0]!.options.videoBitsPerSecond).toBeGreaterThan(1_500_000);
    // the progress goes forward and the time left runs down to nothing
    const fractions = seen.map((p) => p.fraction);
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    expect(seen[0]).toMatchObject({ phase: 'prepare' });
    expect(seen[seen.length - 1]).toMatchObject({ phase: 'finish', fraction: 1, secondsLeft: 0 });
    const record = seen.filter((p) => p.phase === 'record');
    expect(record[0]!.secondsLeft!).toBeGreaterThan(sb.duration - 1);
    expect(record[record.length - 1]!.secondsLeft!).toBeLessThan(1);
  });

  it('makes WebM where only WebM exists, and says so in the result', async () => {
    const r = rig({ mp4: false, webm: true });
    const res = await makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'square'), loadPhoto: photo, logo: null, audio: null, env: r.env });
    expect(res.container).toBe('webm');
    expect(res.mime.startsWith('video/webm')).toBe(true);
    expect([res.width, res.height]).toEqual([1080, 1080]);
  });

  it('says the device cannot make videos when it can record neither', async () => {
    const r = rig({ mp4: false, webm: false });
    await expect(makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, env: r.env })).rejects.toMatchObject({ code: 'unsupported' });
    expect(r.recorders).toHaveLength(0);
  });

  it('stops with a plain error when a picture cannot be read, before any recording starts', async () => {
    const r = rig();
    const input = { ...MINIMAL_INPUT, after: ['gone'] };
    await expect(makeCaseVideo({ storyboard: buildStoryboard(input, 'story'), loadPhoto: photo, logo: null, audio: null, env: r.env })).rejects.toMatchObject({ code: 'picture_failed' });
    expect(r.recorders).toHaveLength(0);
  });

  it('can be cancelled while recording: the recorder is closed and nothing is returned', async () => {
    const r = rig();
    const ctrl = new AbortController();
    let ticks = 0;
    r.onTick.fn = () => {
      if (++ticks === 60) ctrl.abort();
    };
    const run = makeCaseVideo({ storyboard: buildStoryboard(EN_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, signal: ctrl.signal, env: r.env });
    await expect(run).rejects.toBeInstanceOf(VideoError);
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.recorders[0]!.state).toBe('inactive');
  });

  it('is cancelled at once when the signal was already aborted', async () => {
    const r = rig();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, signal: ctrl.signal, env: r.env })).rejects.toMatchObject({ code: 'cancelled' });
    expect(r.recorders).toHaveLength(0);
  });

  it('waits when the screen is hidden (recorder paused, film clock stopped) and carries on where it was when the dentist comes back', async () => {
    const r = rig();
    const sb = buildStoryboard(MINIMAL_INPUT, 'story');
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
    const res = await makeCaseVideo({ storyboard: sb, loadPhoto: photo, logo: null, audio: null, onProgress: (p) => seen.push(p), env: r.env });
    expect(r.recorders[0]!.calls).toEqual(['start', 'pause', 'resume', 'stop']);
    expect(seen.some((p) => p.paused)).toBe(true);
    // the paused stretch was not drawn: the film still has about 30 frames for each of its seconds
    expect(res.framesDrawn).toBeLessThan(sb.duration * 31);
    expect(res.framesDrawn).toBeGreaterThan(sb.duration * 25);
    // the time left never went up
    const left = seen.filter((p) => p.phase === 'record' && p.secondsLeft !== null).map((p) => p.secondsLeft!);
    expect([...left].sort((a, b) => b - a)).toEqual(left);
  });

  it('turns a recorder that fails into a plain error and releases everything', async () => {
    const r = rig();
    r.onTick.fn = () => r.recorders[0]?.onerror?.();
    await expect(makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, env: r.env })).rejects.toMatchObject({ code: 'recorder_failed' });
  });

  it('never talks to the network: it makes no request of its own', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no network in this test')));
    const r = rig();
    await makeCaseVideo({ storyboard: buildStoryboard(MINIMAL_INPUT, 'story'), loadPhoto: photo, logo: null, audio: null, env: r.env });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    void fakeStream;
  });
});
