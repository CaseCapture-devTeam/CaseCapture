import { describe, expect, it, vi } from 'vitest';
import { MAX_HELLO_SECONDS } from '@/features/export/video/hello';
import { HelloError, failureOf, startCapture, type CaptureDeps } from './capture';

/** A camera stream stand-in with a picture track and (maybe) a sound track. */
function stream(audio = true) {
  const stops: string[] = [];
  const track = (kind: string) => ({ kind, stop: () => void stops.push(kind) });
  const tracks = [track('video'), ...(audio ? [track('audio')] : [])];
  return { s: { getTracks: () => tracks, getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'), getVideoTracks: () => tracks.filter((t) => t.kind === 'video') } as unknown as MediaStream, stops };
}

class Rec {
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly s: MediaStream, readonly o: MediaRecorderOptions, readonly empty = false) {
    this.mimeType = o.mimeType ?? '';
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    if (!this.empty) this.ondataavailable?.({ data: new Blob(['frames'], { type: this.mimeType || 'video/webm' }) });
    queueMicrotask(() => this.onstop?.());
  }
}

const denied = () => Object.assign(new Error('x'), { name: 'NotAllowedError' });

function rig(over: Partial<CaseDeps> = {}) {
  const clock = { ms: 0 };
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let next = 1;
  const camera = stream();
  const calls: MediaStreamConstraints[] = [];
  const deps: CaptureDeps = {
    getUserMedia: async (c) => {
      calls.push(c);
      return camera.s;
    },
    newRecorder: (s, o) => new Rec(s, o) as unknown as MediaRecorder,
    isTypeSupported: (m) => m === 'video/webm;codecs=vp9,opus',
    now: () => clock.ms,
    setTimer: (fn, ms) => {
      const id = next++;
      timers.push({ fn, at: clock.ms + ms, id });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === (id as unknown as number));
      if (i >= 0) timers.splice(i, 1);
    },
    ...over,
  };
  /** Move the clock on, running the timers that fall due. */
  const advance = (ms: number) => {
    const end = clock.ms + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      clock.ms = due.at;
      due.fn();
    }
    clock.ms = end;
  };
  return { deps, camera, calls, advance, clock };
}
type CaseDeps = CaptureDeps;

describe('what went wrong, in plain words', () => {
  it('tells a refused permission, a missing camera, a browser that cannot, and the rest', () => {
    expect(failureOf(denied())).toBe('denied');
    expect(failureOf(Object.assign(new Error(), { name: 'SecurityError' }))).toBe('denied');
    expect(failureOf(Object.assign(new Error(), { name: 'NotFoundError' }))).toBe('no_device');
    expect(failureOf(Object.assign(new Error(), { name: 'OverconstrainedError' }))).toBe('no_device');
    expect(failureOf(new TypeError('x'))).toBe('unsupported');
    expect(failureOf(new Error('boom'))).toBe('failed');
    expect(failureOf(new HelloError('no_device'))).toBe('no_device');
    expect(failureOf(null)).toBe('failed');
  });
});

describe('recording the hello with the front camera', () => {
  it('asks for the front camera and the microphone, records, and hands back the clip with its length', async () => {
    const r = rig();
    const cap = await startCapture(r.deps);
    expect(r.calls[0]).toMatchObject({ video: { facingMode: 'user' }, audio: expect.anything() });
    r.advance(4200);
    cap.stop();
    const clip = await cap.result;
    expect(clip.blob.size).toBeGreaterThan(0);
    expect(clip.seconds).toBeCloseTo(4.2, 1);
    expect(clip.hasAudio).toBe(true);
    expect(clip.mime).toBe('video/webm');
    // the camera is let go
    expect(r.camera.stops.sort()).toEqual(['audio', 'video']);
  });

  it('stops by itself after ten seconds: a longer hello cannot be recorded', async () => {
    const r = rig();
    const ticks: number[] = [];
    const cap = await startCapture(r.deps, (s) => ticks.push(s));
    r.advance(30_000);
    const clip = await cap.result;
    expect(clip.seconds).toBeLessThanOrEqual(MAX_HELLO_SECONDS);
    expect(clip.seconds).toBeCloseTo(MAX_HELLO_SECONDS, 1);
    expect(Math.max(...ticks)).toBeLessThanOrEqual(MAX_HELLO_SECONDS);
    expect(r.camera.stops).toHaveLength(2);
  });

  it('a refused permission is a plain "denied", and nothing is left open', async () => {
    const r = rig({
      getUserMedia: async () => {
        throw denied();
      },
    });
    await expect(startCapture(r.deps)).rejects.toMatchObject({ code: 'denied' });
  });

  it('no camera is "no_device"', async () => {
    const r = rig({
      getUserMedia: async () => {
        throw Object.assign(new Error(), { name: 'NotFoundError' });
      },
    });
    await expect(startCapture(r.deps)).rejects.toMatchObject({ code: 'no_device' });
  });

  it('when only the microphone is refused, the picture alone is recorded (a silent hello is better than none)', async () => {
    const camera = stream(false);
    let n = 0;
    const r = rig({
      getUserMedia: async (c) => {
        n++;
        if (c.audio) throw denied();
        return camera.s;
      },
    });
    const cap = await startCapture(r.deps);
    r.advance(2000);
    cap.stop();
    const clip = await cap.result;
    expect(n).toBe(2);
    expect(clip.hasAudio).toBe(false);
  });

  it('a browser with no recorder, or none for the camera, says "unsupported"', async () => {
    await expect(startCapture({ getUserMedia: undefined, newRecorder: undefined })).rejects.toMatchObject({ code: 'unsupported' });
    const r = rig({
      newRecorder: () => {
        throw new Error('no codec');
      },
    });
    await expect(startCapture(r.deps)).rejects.toMatchObject({ code: 'unsupported' });
    // the camera that was opened is let go again
    expect(r.camera.stops).toHaveLength(2);
  });

  it('cancelling lets the camera go and gives nothing', async () => {
    const r = rig();
    const cap = await startCapture(r.deps);
    cap.cancel();
    await expect(cap.result).rejects.toBeInstanceOf(HelloError);
    expect(r.camera.stops).toHaveLength(2);
  });

  it('an empty recording is a failure, not an empty clip', async () => {
    const r = rig({ newRecorder: (s, o) => new Rec(s, o, true) as unknown as MediaRecorder });
    const cap = await startCapture(r.deps);
    cap.stop();
    await expect(cap.result).rejects.toMatchObject({ code: 'failed' });
  });

  it('never touches the network: no request, no beacon', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('no network');
    });
    try {
      const r = rig();
      const cap = await startCapture(r.deps);
      r.advance(3000);
      cap.stop();
      await cap.result;
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
