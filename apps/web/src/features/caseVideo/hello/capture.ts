import { MAX_HELLO_SECONDS } from '@/features/export/video/hello';

/**
 * RECORDING THE HELLO ON THE DEVICE. The phone's front camera and microphone are opened (`getUserMedia`), the dentist's face and voice are recorded with `MediaRecorder`
 * for at most ten seconds, and the finished clip is handed back as a Blob. The stream never leaves the page: it goes into a video element for the dentist to see himself and
 * into the recorder, nothing else. A refused permission, a device with no camera and a browser with no recorder each have their own plain answer, so the studio can say
 * what to do (allow the camera, or pick a clip from the device instead). The browser's pieces are passed in, so every one of those answers is tested without a camera.
 */

export type HelloFailure = 'denied' | 'no_device' | 'unsupported' | 'failed';

export class HelloError extends Error {
  constructor(readonly code: HelloFailure) {
    super(code);
    this.name = 'HelloError';
  }
}

/** What went wrong in the browser's words, in ours. */
export function failureOf(e: unknown): HelloFailure {
  if (e instanceof HelloError) return e.code;
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'no_device';
  if (name === 'TypeError' || name === 'NotSupportedError') return 'unsupported';
  return 'failed';
}

export interface CaptureDeps {
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  newRecorder?: (stream: MediaStream, options: MediaRecorderOptions) => MediaRecorder;
  isTypeSupported?: (mime: string) => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

/** In order of preference: Safari makes MP4, the others WebM. */
export const CLIP_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] as const;

export interface RecordedClip {
  blob: Blob;
  /** Seconds, as measured while recording. */
  seconds: number;
  mime: string;
  /** The microphone was on. */
  hasAudio: boolean;
}

export interface Capture {
  /** The live picture, for the dentist to see himself (shown muted). */
  stream: MediaStream;
  /** Stop now (also done by itself after `MAX_HELLO_SECONDS`). */
  stop: () => void;
  /** Throw the recording away and let the camera go. */
  cancel: () => void;
  /** The finished clip. Rejects with a `HelloError` when the recording failed or was cancelled. */
  result: Promise<RecordedClip>;
}

const VIDEO_ASK = { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } } as const;

/**
 * Open the camera and the microphone and start recording. Throws a `HelloError` when it cannot: `denied` (the permission was refused), `no_device` (no camera), `unsupported`
 * (the browser cannot record), `failed`. If the microphone alone is refused or missing, the picture alone is tried (a silent hello is better than none).
 */
export async function startCapture(deps: CaptureDeps = {}, onTick?: (seconds: number) => void): Promise<Capture> {
  const media = deps.getUserMedia ?? (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia ? (c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c) : undefined);
  const Recorder = typeof MediaRecorder !== 'undefined' ? MediaRecorder : undefined;
  const newRecorder = deps.newRecorder ?? (Recorder ? (s: MediaStream, o: MediaRecorderOptions) => new Recorder(s, o) : undefined);
  if (!media || !newRecorder) throw new HelloError('unsupported');
  const supported = deps.isTypeSupported ?? ((m: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
  const now = deps.now ?? (() => performance.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id));

  let stream: MediaStream;
  try {
    stream = await media({ video: VIDEO_ASK, audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    const code = failureOf(e);
    if (code !== 'denied' && code !== 'no_device') throw new HelloError(code);
    try {
      stream = await media({ video: VIDEO_ASK, audio: false });
    } catch (e2) {
      throw new HelloError(failureOf(e2));
    }
  }
  const hasAudio = stream.getAudioTracks().length > 0;
  const mimeType = CLIP_TYPES.find((m) => supported(m));
  let recorder: MediaRecorder;
  try {
    recorder = newRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : {});
  } catch {
    for (const t of stream.getTracks()) t.stop();
    throw new HelloError('unsupported');
  }
  const chunks: Blob[] = [];
  let cancelled = false;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let ticker: ReturnType<typeof setTimeout> | null = null;
  const release = () => {
    if (timer) clearTimer(timer);
    if (ticker) clearTimer(ticker);
    timer = null;
    ticker = null;
    for (const t of stream.getTracks()) t.stop();
  };
  const result = new Promise<RecordedClip>((resolve, reject) => {
    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    recorder.onerror = () => {
      release();
      reject(new HelloError('failed'));
    };
    recorder.onstop = () => {
      const seconds = Math.min(MAX_HELLO_SECONDS, Math.max(0, (now() - started) / 1000));
      release();
      if (cancelled) return reject(new HelloError('failed'));
      const type = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(chunks, { type });
      if (!blob.size) return reject(new HelloError('failed'));
      resolve({ blob, seconds, mime: type.split(';')[0]!, hasAudio });
    };
  });
  started = now();
  try {
    recorder.start(500);
  } catch {
    release();
    throw new HelloError('unsupported');
  }
  const tick = () => {
    onTick?.(Math.min(MAX_HELLO_SECONDS, (now() - started) / 1000));
    ticker = setTimer(tick, 200);
  };
  tick();
  timer = setTimer(() => {
    if (recorder.state !== 'inactive') recorder.stop();
  }, MAX_HELLO_SECONDS * 1000);
  return {
    stream,
    stop: () => {
      if (recorder.state !== 'inactive') recorder.stop();
    },
    cancel: () => {
      cancelled = true;
      if (recorder.state !== 'inactive') recorder.stop();
      else release();
    },
    result,
  };
}

/** What is known about a clip once the browser has read its first bytes. */
export interface ClipInfo {
  duration: number;
  w: number;
  h: number;
}

/**
 * The length and the size of a clip, read by a video element on this device. A clip the recorder made has no length in its header (the browser says Infinity): the length
 * measured while recording is used, else the usual trick (ask for a second far past the end, and the browser finds the real end).
 */
export async function readClipInfo(blob: Blob, knownSeconds?: number): Promise<ClipInfo | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(blob);
  try {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = url;
    const loaded = await new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(false), 10_000);
      v.onloadedmetadata = () => {
        clearTimeout(t);
        resolve(true);
      };
      v.onerror = () => {
        clearTimeout(t);
        resolve(false);
      };
    });
    if (!loaded || !v.videoWidth) return null;
    let duration = v.duration;
    if (!Number.isFinite(duration)) {
      if (knownSeconds && knownSeconds > 0) duration = knownSeconds;
      else {
        v.currentTime = 1e9;
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 4000);
          v.ontimeupdate = () => {
            clearTimeout(t);
            resolve();
          };
        });
        duration = Number.isFinite(v.duration) ? v.duration : v.currentTime;
      }
    }
    return { duration: Math.max(0, duration), w: v.videoWidth, h: v.videoHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
