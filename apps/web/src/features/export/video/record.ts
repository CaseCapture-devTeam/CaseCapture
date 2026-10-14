/**
 * Choosing how the film is recorded. The browser's own MediaRecorder turns the canvas and the music into a file. Where it can make an MP4 (H.264 + AAC: Chrome, Edge,
 * Safari 14.1 and later) that is what we ask for, because WhatsApp, Instagram and every phone play it. Where only WebM exists (Firefox) the film is made as WebM and the
 * dentist is told plainly that WhatsApp may not play it. Pure apart from the `isTypeSupported` question, so it is tested with a stand-in.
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

/** Bits per second for the picture: sharp enough for text and photos, small enough to send (about 9 MB for a 25 second story). */
export function videoBitrate(width: number, height: number): number {
  const pixels = width * height;
  return Math.round(Math.min(4_500_000, Math.max(1_800_000, pixels * 30 * 0.047)));
}
export const AUDIO_BITRATE = 96_000;
export const FPS = 30;

/** The extension and the Content-Type of a finished film. */
export const extensionOf = (container: 'mp4' | 'webm'): 'mp4' | 'webm' => container;
