import { describe, expect, it } from 'vitest';
import { AUDIO_BITRATE, FPS, H264_CODECS, MAX_FILE_BYTES, MP4_TYPES, WEBM_TYPES, pickMime, videoBitrate } from './record';

describe('how the film is recorded', () => {
  it('prefers MP4 (H.264 + AAC) wherever the browser can record it', () => {
    const picked = pickMime(() => true);
    expect(picked).toEqual({ mime: MP4_TYPES[0], container: 'mp4' });
  });

  it('falls back through the MP4 types, and uses the first one the browser says yes to', () => {
    expect(pickMime((m) => m === 'video/mp4')).toEqual({ mime: 'video/mp4', container: 'mp4' });
    expect(pickMime((m) => m === MP4_TYPES[2])).toEqual({ mime: MP4_TYPES[2], container: 'mp4' });
  });

  it('where only WebM exists (Firefox) it makes WebM, and says so', () => {
    expect(pickMime((m) => m.startsWith('video/webm'))).toEqual({ mime: WEBM_TYPES[0], container: 'webm' });
    expect(pickMime((m) => m === 'video/webm')).toEqual({ mime: 'video/webm', container: 'webm' });
  });

  it('where nothing can be recorded it says so', () => {
    expect(pickMime(() => false)).toBeNull();
  });

  it('runs at 30 frames a second and tries H.264 High, Main and Baseline', () => {
    expect(FPS).toBe(30);
    expect(H264_CODECS[0]).toBe('avc1.640028');
    expect(H264_CODECS.every((c) => /^avc1\.[0-9a-f]{6}$/i.test(c))).toBe(true);
  });
});

describe('the bit rate', () => {
  const megabytes = (bitrate: number, seconds: number) => ((bitrate + AUDIO_BITRATE) * seconds) / 8 / 1_048_576;

  it('keeps a film of any length near or under the size budget, a short one at a better quality than a long one', () => {
    for (const [w, h] of [
      [1080, 1920],
      [1080, 1080],
      [1920, 1080],
    ] as const) {
      for (const seconds of [15, 30, 60, 90]) {
        const b = videoBitrate(w, h, seconds);
        expect(megabytes(b, seconds), `${w}x${h} ${seconds}s`).toBeLessThanOrEqual(MAX_FILE_BYTES / 1_048_576 + 0.5);
        expect(b).toBeGreaterThanOrEqual(700_000);
        expect(b).toBeLessThanOrEqual(4_500_000);
      }
    }
    expect(videoBitrate(1080, 1920, 30)).toBeGreaterThan(videoBitrate(1080, 1920, 90));
  });

  it('a square film is lighter than a tall one of the same length, and the length is optional', () => {
    expect(videoBitrate(1080, 1080, 30)).toBeLessThan(videoBitrate(1080, 1920, 30));
    expect(videoBitrate(1080, 1920)).toBe(videoBitrate(1080, 1920, 30));
  });
});
