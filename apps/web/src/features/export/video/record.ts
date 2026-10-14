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

export const AUDIO_BITRATE = 96_000;
export const FPS = 30;
/** About how big a film may get: a WhatsApp video should stay under 16 MB, and a phone's gallery should not fill up. */
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

/**
 * Bits per second for the picture: sharp enough for text and photos, and small enough to send. The pictures are mostly still (cards, photos with a slow zoom), so a modest
 * rate is enough; a long film gets a lower rate so that it stays under `MAX_FILE_BYTES`.
 */
export function videoBitrate(width: number, height: number, seconds = 30): number {
  const byPixels = width * height * FPS * 0.045;
  const byBudget = (MAX_FILE_BYTES * 8) / Math.max(1, seconds) - AUDIO_BITRATE;
  return Math.round(Math.min(4_500_000, Math.max(700_000, Math.min(byPixels, byBudget))));
}

/** H.264 profiles and levels to try, best first (High, Main, Baseline at level 4.0, then a higher level). */
export const H264_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42E028', 'avc1.640033'] as const;

/** The extension and the Content-Type of a finished film. */
export const extensionOf = (container: 'mp4' | 'webm'): 'mp4' | 'webm' => container;
