import { SUPPORT_IMAGE_MAX_BYTES, type SupportContextMeta, type SupportLang } from '@casecapture/shared';
import { isCoarsePointer } from '@/lib/hooks';

/**
 * Screenshots for the support chat.
 *
 * Privacy first: a capture is taken ONCE (a real frame from the browser's own screen capture) and two copies are made
 * from it. The "hidden" copy has every patient photo pixelated and every patient name / file number covered on the
 * finished picture itself, using the positions measured in the live page at that moment. The dentist can switch to the real screen in the preview; the hidden copy is
 * the default. Nothing here ever leaves the device until the dentist presses Send.
 */

/** Marks that must stay in sync with the components: photos and patient text are tagged with these attributes. */
export const PATIENT_PHOTO_ATTR = 'data-patient-photo';
export const PATIENT_FIELD_ATTR = 'data-patient-field';
/** The support panel and its bubble carry this attribute so a capture never shows them. */
export const SUPPORT_UI_ATTR = 'data-support-ui';

export const MAX_EDGE = 1600;
const COVER_TEXT = '••••';

// ---------------------------------------------------------------- pure helpers

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The image is a screen capture (hidden by default) or a picture the dentist chose (nothing to hide automatically). */
export type PictureKind = 'capture' | 'attached';

/** Only a capture can be masked; an attached picture is sent as chosen (the dentist gets a reminder instead). */
export const shouldMask = (kind: PictureKind, hidePatientData: boolean): boolean => kind === 'capture' && hidePatientData;

/** Scale (width, height) down so the longer side is at most `max`; never enlarges. Whole pixels. */
export function fitSize(width: number, height: number, max = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max || longest <= 0) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const k = max / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Next JPEG quality to try when the file is still too big; null = give up lowering (shrink the picture instead). */
export function nextQuality(current: number): number | null {
  const next = Math.round((current - 0.1) * 100) / 100;
  return next >= 0.4 ? next : null;
}

/**
 * Remove everything from a page path that could identify something: a segment with a digit, a very long segment, or
 * anything that is not letters becomes "item"; what is left only has letters, slashes and hyphens (max 80).
 */
export function stripIds(pathname: string): string {
  const parts = pathname
    .split('?')[0]!
    .split('#')[0]!
    .split('/')
    .filter((p) => p !== '')
    .map((p) => (/^[A-Za-z]+(?:-[A-Za-z]+)*$/.test(p) && p.length <= 24 ? p : 'item'));
  const path = `/${parts.join('/')}`;
  return path.length <= 80 ? path : path.slice(0, 80).replace(/\/[^/]*$/, '') || '/';
}

export interface ContextEnv {
  appVersion: string;
  lang: SupportLang;
  theme: 'light' | 'dark';
  viewport: { width: number; height: number };
  online: boolean;
  plan: string;
}

/** What staff may see about where the dentist was: no ids, no names, nothing typed. */
export function buildContextMeta(location: { pathname: string }, env: ContextEnv): SupportContextMeta {
  const clean = (s: string, fallback: string) => (/^[\w.+-]{1,32}$/.test(s) ? s : fallback);
  return {
    path: stripIds(location.pathname),
    appVersion: clean(env.appVersion, '0.0.0'),
    lang: env.lang === 'ar' ? 'ar' : 'en',
    theme: env.theme === 'dark' ? 'dark' : 'light',
    viewport: `${Math.max(10, Math.round(env.viewport.width))}x${Math.max(10, Math.round(env.viewport.height))}`,
    online: env.online,
    plan: clean(env.plan, 'unknown'),
  };
}

/** Overlap of two boxes, or null when they do not overlap by at least one pixel. */
export function intersectRects(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return x1 - x0 < 1 || y1 - y0 < 1 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The part of a box that is really visible: inside the screen and inside every scrolling/clipping ancestor. Null = not visible. */
export function clipToAncestors(box: Rect, view: { width: number; height: number }, ancestors: Rect[]): Rect | null {
  let out: Rect | null = intersectRects(box, { x: 0, y: 0, width: view.width, height: view.height });
  for (const a of ancestors) {
    if (!out) return null;
    out = intersectRects(out, a);
  }
  return out;
}

/**
 * Boxes of tagged elements (already clipped to what is visible), scaled to the picture's pixels. The picture can be a
 * different size from the page (screen density, browser zoom), so each direction has its own scale. Empty boxes are dropped.
 */
export function toMaskRects(boxes: Rect[], view: { width: number; height: number }, frame: { width: number; height: number }): Rect[] {
  const sx = frame.width / Math.max(1, view.width);
  const sy = frame.height / Math.max(1, view.height);
  const out: Rect[] = [];
  for (const b of boxes) {
    const x0 = Math.max(0, b.x);
    const y0 = Math.max(0, b.y);
    const x1 = Math.min(view.width, b.x + b.width);
    const y1 = Math.min(view.height, b.y + b.height);
    if (x1 - x0 < 1 || y1 - y0 < 1) continue;
    out.push({ x: Math.floor(x0 * sx), y: Math.floor(y0 * sy), width: Math.ceil((x1 - x0) * sx), height: Math.ceil((y1 - y0) * sy) });
  }
  return out;
}

/** The picture has the same shape as this page's window (within 3 %), so the masks can be mapped onto it. */
export function frameMatchesView(frame: { width: number; height: number }, view: { width: number; height: number }): boolean {
  if (frame.width <= 0 || frame.height <= 0 || view.width <= 0 || view.height <= 0) return false;
  const a = frame.width / frame.height;
  const b = view.width / view.height;
  return Math.abs(a - b) / b <= 0.03;
}

/** The dentist closed or dismissed the browser's "choose what to share" window (or the permission was refused): not an error. */
export class CaptureCancelled extends Error {
  constructor() {
    super('capture_cancelled');
    this.name = 'CaptureCancelled';
  }
}

export const isCaptureCancel = (e: unknown): boolean => {
  const name = (e as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'AbortError' || name === 'CaptureCancelled';
};

/**
 * Real capture needs a computer: phones and tablets either lack the web capture API or cannot use it, so they get the
 * "take a screenshot with your buttons, then attach it" guide instead.
 */
export function canCaptureScreen(
  mediaDevices: { getDisplayMedia?: unknown } | undefined = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
  coarse: boolean = isCoarsePointer(),
): boolean {
  return !!mediaDevices && typeof mediaDevices.getDisplayMedia === 'function' && !coarse;
}

// ---------------------------------------------------------------- the "attach a screenshot" guide (phones and tablets)

const GUIDE_SEEN_KEY = 'cc.support.attachGuideSeen';

/** Whether the dentist already saw the screenshot guide on this device. */
export function guideSeen(): boolean {
  try {
    return localStorage.getItem(GUIDE_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markGuideSeen(): void {
  try {
    localStorage.setItem(GUIDE_SEEN_KEY, '1');
  } catch {
    /* private mode: the guide may show again, which is harmless */
  }
}

/** The first Attach tap on a device that cannot capture the screen opens the guide; after that (or on a computer) it opens the picker. */
export const needsGuide = (canCapture: boolean): boolean => !canCapture && !guideSeen();

// ---------------------------------------------------------------- capture

export interface Captured {
  /** Patient photos pixelated, patient names and file numbers covered (the same picture as `unmasked` when masking was skipped). */
  masked: HTMLCanvasElement;
  /** The screen exactly as it was. */
  unmasked: HTMLCanvasElement;
  /** True when the dentist shared something other than this page, so nothing could be hidden automatically. */
  maskSkipped: boolean;
}

/** Position of every tagged element that is really visible right now (not scrolled out, not clipped, not covered). */
function measureVisible(selector: string, view: { width: number; height: number }): Rect[] {
  const out: Rect[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
    const r = el.getBoundingClientRect();
    const clips: Rect[] = [];
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const ar = a.getBoundingClientRect();
        clips.push({ x: ar.left, y: ar.top, width: ar.width, height: ar.height });
      }
    }
    const box = clipToAncestors({ x: r.left, y: r.top, width: r.width, height: r.height }, view, clips);
    if (!box) continue;
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue;
    out.push(box);
  }
  return out;
}

function copyOf(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = canvas.width;
  c.height = canvas.height;
  c.getContext('2d')!.drawImage(canvas, 0, 0);
  return c;
}

/** Replace a rectangle with a coarse mosaic of itself (works in every browser, unlike canvas blur filters). */
function pixelate(canvas: HTMLCanvasElement, r: Rect) {
  const ctx = canvas.getContext('2d')!;
  const block = Math.max(12, Math.round(Math.min(r.width, r.height) / 6));
  const w = Math.max(1, Math.round(r.width / block));
  const h = Math.max(1, Math.round(r.height / block));
  const tiny = document.createElement('canvas');
  tiny.width = w;
  tiny.height = h;
  const tctx = tiny.getContext('2d')!;
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, w, h);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, w, h, r.x, r.y, r.width, r.height);
  ctx.restore();
}

/** Cover a rectangle with a plain box and a row of dots. */
function cover(canvas: HTMLCanvasElement, r: Rect, scale: number) {
  const ctx = canvas.getContext('2d')!;
  ctx.save();
  ctx.fillStyle = '#d6dbe3';
  ctx.fillRect(r.x, r.y, r.width, r.height);
  ctx.fillStyle = '#4b5563';
  ctx.font = `600 ${Math.max(10, Math.min(r.height * 0.55, 18 * scale))}px sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(COVER_TEXT, r.x + Math.min(8 * scale, r.width / 4), r.y + r.height / 2, Math.max(10, r.width - 8));
  ctx.restore();
}

/** The browser may take a long time to answer because its "choose what to share" window is open; give up quietly after this. */
const CAPTURE_TIMEOUT_MS = 60_000;

/** Reject if `promise` takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('capture_timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export const stopStream = (stream: MediaStream | null | undefined) => stream?.getTracks().forEach((t) => t.stop());

/** Shared flags between the capture and its timeout, so a stream that arrives late is still switched off. */
export interface RunState {
  abandoned: boolean;
  gotStream: boolean;
}

/**
 * Ask the browser for the screen, run `run`, and ALWAYS stop every track afterwards (done, failed, or abandoned after a
 * timeout) so the browser's "sharing" indicator never stays on.
 */
export async function withDisplayStream<T>(
  getDisplayMedia: () => Promise<MediaStream>,
  state: RunState,
  run: (stream: MediaStream) => Promise<T>,
): Promise<T> {
  const stream = await getDisplayMedia();
  state.gotStream = true;
  try {
    if (state.abandoned) throw new CaptureCancelled();
    return await run(stream);
  } finally {
    stopStream(stream);
  }
}

const afterFrames = (n: number) =>
  new Promise<void>((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
    step(n);
  });
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };

/** Wait for the next picture from the stream; a still page may not send one, so never wait longer than `maxMs`. */
function nextVideoFrame(video: FrameVideo, maxMs: number): Promise<void> {
  if (typeof video.requestVideoFrameCallback !== 'function') return delay(Math.min(maxMs, 250));
  return Promise.race([new Promise<void>((r) => video.requestVideoFrameCallback!(() => r())), delay(maxMs)]);
}

async function waitFirstFrame(video: FrameVideo): Promise<void> {
  if (typeof video.requestVideoFrameCallback === 'function') {
    await nextVideoFrame(video, 2000);
  } else if (video.readyState < 2) {
    await Promise.race([new Promise<void>((r) => video.addEventListener('loadeddata', () => r(), { once: true })), delay(2000)]);
  }
  // Let the browser's own "sharing" bar and the first frame settle.
  await delay(250);
}

async function grab(stream: MediaStream): Promise<Captured> {
  const track = stream.getVideoTracks()[0];
  const surface = (track?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface;
  const video: FrameVideo = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
    await waitFirstFrame(video);

    // Hide the support panel and bubble, and give the page and the stream time to show that.
    const root = document.documentElement;
    root.setAttribute('data-capturing', '');
    try {
      await afterFrames(2);
      await nextVideoFrame(video, 400);
      await delay(80);
      // Measure and grab in the same moment: the picture is of exactly this state.
      const view = { width: window.innerWidth, height: window.innerHeight };
      const photos = measureVisible(`[${PATIENT_PHOTO_ATTR}]`, view);
      const fields = measureVisible(`[${PATIENT_FIELD_ATTR}]`, view);
      const frame = { width: video.videoWidth, height: video.videoHeight };
      if (frame.width < 2 || frame.height < 2) throw new Error('no_frame');
      const base = document.createElement('canvas');
      base.width = frame.width;
      base.height = frame.height;
      base.getContext('2d')!.drawImage(video, 0, 0, frame.width, frame.height);
      // Another window or screen was chosen: its content does not line up with this page, so nothing can be hidden for sure.
      if (surface !== 'browser' || !frameMatchesView(frame, view)) return { masked: base, unmasked: base, maskSkipped: true };
      const masked = copyOf(base);
      const scale = frame.width / view.width;
      for (const r of toMaskRects(photos, view, frame)) pixelate(masked, r);
      for (const r of toMaskRects(fields, view, frame)) cover(masked, r, scale);
      return { masked, unmasked: base, maskSkipped: false };
    } finally {
      root.removeAttribute('data-capturing');
    }
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

/**
 * Take a real picture of this browser tab through the browser's own screen capture (the dentist approves it in the
 * browser), grab one frame and stop sharing straight away. The support panel is hidden for that frame.
 * Rejects with a cancel (see `isCaptureCancel`) when the dentist declines or leaves the picker open.
 */
export async function captureScreen(): Promise<Captured> {
  const state: RunState = { abandoned: false, gotStream: false };
  const options = {
    video: { displaySurface: 'browser' },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
  };
  // The options are newer than the TypeScript DOM typings.
  const ask = () => navigator.mediaDevices.getDisplayMedia(options as unknown as DisplayMediaStreamOptions);
  try {
    return await withTimeout(withDisplayStream(ask, state, grab), CAPTURE_TIMEOUT_MS);
  } catch (e) {
    state.abandoned = true;
    // Still waiting for the picker when time ran out: the dentist just walked away, nothing failed.
    if ((e as Error)?.message === 'capture_timeout' && !state.gotStream) throw new CaptureCancelled();
    throw e;
  }
}

// ---------------------------------------------------------------- shrinking

export interface Shrunk {
  blob: Blob;
  width: number;
  height: number;
}

async function toBitmapSource(source: HTMLCanvasElement | Blob): Promise<{ draw: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (source instanceof HTMLCanvasElement) return { draw: source, width: source.width, height: source.height, close: () => undefined };
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(source);
      return { draw: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall through to an <img> */
    }
  }
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { draw: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', quality));

/**
 * A JPEG of at most 1600 px on the longer side and at most 1.5 MB: quality starts at 0.8 and drops until it fits,
 * then the picture itself shrinks. A picture chosen from the gallery goes through here too (it is often several MB).
 */
export async function downscale(source: HTMLCanvasElement | Blob, opts: { maxEdge?: number; maxBytes?: number } = {}): Promise<Shrunk> {
  const maxBytes = opts.maxBytes ?? SUPPORT_IMAGE_MAX_BYTES;
  const src = await toBitmapSource(source);
  try {
    let edge = opts.maxEdge ?? MAX_EDGE;
    for (let round = 0; round < 6; round++) {
      const size = fitSize(src.width, src.height, edge);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d')!;
      // A flat white base: a transparent PNG would turn black as a JPEG.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(src.draw, 0, 0, size.width, size.height);
      let quality: number | null = 0.8;
      while (quality !== null) {
        const blob = await toBlob(canvas, quality);
        if (blob.size <= maxBytes) return { blob, width: size.width, height: size.height };
        quality = nextQuality(quality);
      }
      edge = Math.round(edge * 0.8);
    }
    throw new Error('Could not make the picture small enough.');
  } finally {
    src.close();
  }
}
