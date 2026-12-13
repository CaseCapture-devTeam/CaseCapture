import { describe, expect, it } from 'vitest';
import { AUDIO_BITRATE, FPS, H264_CODECS, MAX_FILE_BYTES, MAX_LONG_FILE_BYTES, MAX_VIDEO_BITRATE, MIN_LONG_VIDEO_BITRATE, MIN_VIDEO_BITRATE, MP4_TYPES, WEBM_TYPES, fileBudget, pickMime, videoBitrate } from './record';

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
        expect(b).toBeGreaterThanOrEqual(MIN_VIDEO_BITRATE);
        expect(b).toBeLessThanOrEqual(MAX_VIDEO_BITRATE);
      }
    }
    expect(videoBitrate(1080, 1920, 30)).toBeGreaterThan(videoBitrate(1080, 1920, 90));
  });

  it('the bit rate table: three shapes at 30, 60 and 90 seconds', () => {
    const mbps = (w: number, h: number, s: number) => Math.round((videoBitrate(w, h, s) / 1_000_000) * 100) / 100;
    expect([30, 60, 90].map((s) => mbps(1080, 1920, s))).toEqual([7.46, 5.46, 3.6]);
    expect([30, 60, 90].map((s) => mbps(1080, 1080, s))).toEqual([4.2, 4.2, 3.6]);
    expect([30, 60, 90].map((s) => mbps(1920, 1080, s))).toEqual([7.46, 5.46, 3.6]);
    expect(AUDIO_BITRATE).toBe(128_000);
    expect(MAX_FILE_BYTES).toBe(40 * 1024 * 1024);
  });

  it('a film of up to 3 minutes (the whole story) stays under 58 MB at a sharp rate: the budget grows with the length instead of the picture going soft', () => {
    const mbps = (w: number, h: number, s: number) => Math.round((videoBitrate(w, h, s) / 1_000_000) * 100) / 100;
    // 90 seconds is exactly as before; longer films get a bigger budget, in a straight line to 56 MB at 180 seconds
    expect(fileBudget(60)).toBe(MAX_FILE_BYTES);
    expect(fileBudget(90)).toBe(MAX_FILE_BYTES);
    expect(fileBudget(180)).toBe(MAX_LONG_FILE_BYTES);
    expect(fileBudget(400)).toBe(MAX_LONG_FILE_BYTES);
    expect(fileBudget(135)).toBe(Math.round((MAX_FILE_BYTES + MAX_LONG_FILE_BYTES) / 2));
    expect(mbps(1080, 1920, 90)).toBe(3.6);
    expect(mbps(1080, 1920, 135)).toBe(2.85);
    expect(mbps(1080, 1920, 180)).toBe(2.48);
    for (const [w, h] of [
      [1080, 1920],
      [1080, 1080],
      [1920, 1080],
    ] as const) {
      let last = Infinity;
      for (let seconds = 90; seconds <= 180; seconds += 10) {
        const b = videoBitrate(w, h, seconds);
        expect(b, `${w}x${h} ${seconds}s keeps the sharper floor`).toBeGreaterThanOrEqual(MIN_LONG_VIDEO_BITRATE);
        expect(b).toBeLessThanOrEqual(last);
        last = b;
        expect(((b + AUDIO_BITRATE) * seconds) / 8 / 1_048_576, `${w}x${h} ${seconds}s`).toBeLessThanOrEqual(MAX_LONG_FILE_BYTES / 1_048_576 + 0.5);
      }
    }
    // a film of 3 minutes is never over 58 MB
    expect(((videoBitrate(1080, 1920, 180) + AUDIO_BITRATE) * 180) / 8 / 1_048_576).toBeLessThan(58);
  });

  it('a square film is lighter than a tall one of the same length, and the length is optional', () => {
    expect(videoBitrate(1080, 1080, 30)).toBeLessThan(videoBitrate(1080, 1920, 30));
    expect(videoBitrate(1080, 1920)).toBe(videoBitrate(1080, 1920, 30));
  });
});
