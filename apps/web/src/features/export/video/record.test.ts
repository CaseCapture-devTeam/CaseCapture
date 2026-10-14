import { describe, expect, it } from 'vitest';
import { MP4_TYPES, WEBM_TYPES, pickMime, videoBitrate } from './record';
import { chimesOf } from './engine';
import { chordAt } from './music';
import { buildStoryboard } from './storyboard';
import { EN_INPUT } from './testKit';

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

  it('a 25 second story stays well under 10 MB at the chosen bit rate, and a square is lighter', () => {
    const story = videoBitrate(1080, 1920);
    const square = videoBitrate(1080, 1080);
    expect((story * 25) / 8 / 1_000_000 + 0.3).toBeLessThan(10);
    expect(square).toBeLessThan(story);
    expect(square).toBeGreaterThanOrEqual(1_800_000);
  });
});

describe('the music plan', () => {
  it('changes chord about half-way through', () => {
    const plan = { duration: 20 };
    expect(chordAt(plan, 1)).not.toEqual(chordAt(plan, 19));
    expect(chordAt(plan, 1)).toEqual(chordAt(plan, 5));
  });

  it('has a chime at every scene after the first and at the glint on the new smile', () => {
    const sb = buildStoryboard(EN_INPUT, 'story');
    const chimes = chimesOf(sb);
    expect(chimes).toHaveLength(sb.scenes.length);
    expect([...chimes].sort((a, b) => a - b)).toEqual(chimes);
    expect(chimes.every((c) => c > 0 && c < sb.duration)).toBe(true);
  });
});
