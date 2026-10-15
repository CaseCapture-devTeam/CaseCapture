/**
 * Choosing how the film is recorded.
 *
 * The first choice is WebCodecs: the browser's own video and audio encoders, fed every frame at its exact time, faster than the film plays and with perfectly even frames
 * (`engine.ts`). Where they are missing, or cannot make H.264, the film is recorded live with the browser's MediaRecorder, which turns the canvas and the music into a
 * file as they play. Where that can make an MP4 (H.264 + AAC: Chrome, Edge, Safari 14.1 and later) that is what we ask for, because WhatsApp, Instagram and every phone play it.
 * Where only WebM exists (Firefox) the film is made as WebM and the dentist is told plainly that WhatsApp may not play it. Pure apart from the `isTypeSupported` question, so it
 * is tested with a stand-in.
 */

/** In order of preference. The first that the browser says it can record wins. */
export const MP4_TYPES = ['video/mp4;codecs=avc1.4d002a,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4'] as const;
export const WEBM_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] as const;

export interface PickedMime {
  mime: string;
  container: 'mp4' | 'webm';
}

export function pickMime(isSupported: (mime: string) => boolean): PickedMime | null {
  for (const mime of MP4_TYPES) if (isSupported(mime)) return { mime, container: 'mp4' };
  for (const mime of WEBM_TYPES) if (isSupported(mime)) return { mime, container: 'webm' };
  return null;
}

export const AUDIO_BITRATE = 128_000;
export const FPS = 30;
/** About how big a film may get: WhatsApp takes a video up to 64 MB (and shrinks it again anyway), Instagram and a phone's gallery are fine with this. */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;
/**
 * The "whole story" film runs up to 180 seconds. Held to 40 MB it would get 1.6 Mbps (soft text and photos), and at the usual floor of 2.5 Mbps it would be 56 MB, so the budget itself
 * grows for a film longer than the full story's 90 seconds: from 40 MB at 90 seconds, in a straight line, to 56 MB at 180 seconds (still under the 64 MB WhatsApp takes), and the floor
 * for such a film is 2.0 Mbps. A film of 90 seconds or less is exactly as before.
 */
export const LONG_FILM_FROM_SECONDS = 90;
export const LONG_FILM_TO_SECONDS = 180;
export const MAX_LONG_FILE_BYTES = 56 * 1024 * 1024;
export const MIN_LONG_VIDEO_BITRATE = 2_000_000;
/** The picture never gets less than this (text and photos turn to mush below it) nor more than this (more is only size). */
export const MIN_VIDEO_BITRATE = 2_500_000;
export const MAX_VIDEO_BITRATE = 12_000_000;
/** Bits per pixel per frame: photos with a slow zoom and small text need a generous rate (1080 x 1920 at 30 a second is about 7.5 Mbps). */
const BITS_PER_PIXEL = 0.12;

/**
 * Bits per second for the picture: sharp enough for text and photos, and small enough to send. The rate follows the number of pixels; a long film gets a lower rate so that it
 * stays under `MAX_FILE_BYTES` (a 90 second story is about 3.4 Mbps), but never below `MIN_VIDEO_BITRATE`.
 */
export function videoBitrate(width: number, height: number, seconds = 30): number {
  const byPixels = width * height * FPS * BITS_PER_PIXEL;
  const byBudget = (fileBudget(seconds) * 8) / Math.max(1, seconds) - AUDIO_BITRATE;
  const floor = seconds > LONG_FILM_FROM_SECONDS ? MIN_LONG_VIDEO_BITRATE : MIN_VIDEO_BITRATE;
  return Math.round(Math.min(MAX_VIDEO_BITRATE, Math.max(floor, Math.min(byPixels, byBudget))));
}

/** The most bytes a film of this length may take: `MAX_FILE_BYTES` up to 90 seconds, growing in a straight line to `MAX_LONG_FILE_BYTES` at 180 seconds. */
export function fileBudget(seconds: number): number {
  if (seconds <= LONG_FILM_FROM_SECONDS) return MAX_FILE_BYTES;
  const k = Math.min(1, (seconds - LONG_FILM_FROM_SECONDS) / (LONG_FILM_TO_SECONDS - LONG_FILM_FROM_SECONDS));
  return Math.round(MAX_FILE_BYTES + (MAX_LONG_FILE_BYTES - MAX_FILE_BYTES) * k);
}

/** H.264 profiles and levels to try, best first (High, Main, Baseline at level 4.0, then a higher level). */
export const H264_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42E028', 'avc1.640033'] as const;

/** The extension and the Content-Type of a finished film. */
export const extensionOf = (container: 'mp4' | 'webm'): 'mp4' | 'webm' => container;
