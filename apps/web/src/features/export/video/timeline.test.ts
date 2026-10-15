import { describe, expect, it } from 'vitest';
import { FPS, frameAt, frameCount, frameDurationUs, frameTime, frameTimes, frameTimestampUs, hasContent, playable, snapToFrame } from './timeline';
import { applyEdits, buildStoryboard, cuesOf } from './storyboard';
import { EN_INPUT, MINIMAL_INPUT } from './testKit';

describe('the timeline: a fixed clock of 30 frames for every second', () => {
  it('has exactly the frames of the film and puts frame i at i/30 s', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const times = frameTimes(sb.duration);
    expect(times).toHaveLength(frameCount(sb.duration));
    expect(times).toHaveLength(Math.round(sb.duration * FPS));
    times.forEach((t, i) => expect(t).toBe(frameTime(i)));
    expect(times[0]).toBe(0);
    expect(times[1]! - times[0]!).toBeCloseTo(1 / 30, 12);
    // the film length is a whole number of frames
    expect(sb.duration * FPS).toBeCloseTo(Math.round(sb.duration * FPS), 6);
  });

  it('gives the same frame times, and the same picture for each, however often it is asked (determinism)', () => {
    const a = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: 'bold' });
    const b = buildStoryboard(EN_INPUT, { format: 'story', length: 'full', style: 'bold' });
    expect(frameTimes(a.duration)).toEqual(frameTimes(b.duration));
    const first = frameTimes(a.duration).map((t) => frameAt(a, t, 0.35));
    const second = frameTimes(b.duration).map((t) => frameAt(b, t, 0.35));
    expect(first).toEqual(second);
    // asking again, out of order, gives the same answer: nothing is remembered between frames
    expect(frameAt(a, 12.3, 0.35)).toEqual(frameAt(a, 12.3, 0.35));
  });

  it('counts every frame once: timestamps in whole microseconds that never drift', () => {
    const n = frameCount(90);
    expect(n).toBe(2700);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d = frameDurationUs(i);
      expect([33333, 33334]).toContain(d);
      sum += d;
      expect(frameTimestampUs(i + 1) - frameTimestampUs(i)).toBe(d);
    }
    expect(sum).toBe(90_000_000);
    expect(frameTimestampUs(0)).toBe(0);
  });

  it('puts every scene start on a frame, and the scenes end to end with no gap', () => {
    for (const length of ['short', 'full'] as const) {
      const sb = buildStoryboard(EN_INPUT, { format: 'story', length });
      const on = playable(sb);
      on.forEach((s, i) => {
        expect(snapToFrame(s.start)).toBeCloseTo(s.start, 9);
        expect(snapToFrame(s.end)).toBeCloseTo(s.end, 9);
        if (i > 0) expect(s.start).toBeCloseTo(on[i - 1]!.end, 9);
      });
      expect(on[0]!.start).toBe(0);
      expect(on[on.length - 1]!.end).toBeCloseTo(sb.duration, 9);
    }
  });

  it('lands the first frame of a scene on that scene, and the frame before on the scene before', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const on = playable(sb);
    on.forEach((s, i) => {
      if (i === 0) return;
      const fi = Math.round(s.start * FPS);
      expect(sb.scenes[frameAt(sb, frameTime(fi)).index]!.id).toBe(s.id);
      expect(sb.scenes[frameAt(sb, frameTime(fi - 1)).index]!.id).toBe(on[i - 1]!.id);
    });
  });

  it('hands one scene over to the next over the length of the look, with the scene before shown as it ended', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const second = playable(sb)[1]!;
    const f0 = frameAt(sb, second.start, 0.35);
    expect(f0.from).toEqual({ index: sb.scenes.findIndex((s) => s.id === playable(sb)[0]!.id), k: 0 });
    const mid = frameAt(sb, second.start + 0.175, 0.35);
    expect(mid.from!.k).toBeCloseTo(0.5, 5);
    expect(frameAt(sb, second.start + 0.4, 0.35).from).toBeNull();
    // a hard cut has no hand-over
    expect(frameAt(sb, second.start, 0).from).toBeNull();
    // the first scene has nothing before it
    expect(frameAt(sb, 0, 0.35).from).toBeNull();
  });

  it('holds the last picture past the end and the first before the start', () => {
    const sb = buildStoryboard(MINIMAL_INPUT, 'story');
    const end = frameAt(sb, sb.duration + 50);
    expect(end.t).toBe(sb.duration);
    expect(sb.scenes[end.index]!.kind).toBe('card');
    expect(frameAt(sb, -5).t).toBe(0);
  });

  it('a scene switched off, or with nothing left to show, is not on the timeline', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const findings = sb.scenes.find((s) => s.kind === 'findings')!;
    expect(hasContent(findings)).toBe(true);
    const off = applyEdits(sb, { off: [findings.id] });
    expect(playable(off).some((s) => s.id === findings.id)).toBe(false);
    expect(off.duration).toBeLessThan(sb.duration);
    // every row off = nothing to show
    if (findings.kind !== 'findings') throw new Error('findings expected');
    const empty = applyEdits(sb, { off: findings.items.map((i) => i.id) });
    expect(playable(empty).some((s) => s.id === findings.id)).toBe(false);
  });

  it('the music marks every scene after the first, and the new smile and the before / after are the big moments', () => {
    const sb = buildStoryboard(EN_INPUT, { format: 'story', length: 'full' });
    const cues = cuesOf(sb);
    expect(cues).toHaveLength(playable(sb).length - 1);
    expect(cues.filter((c) => c.big).length).toBeGreaterThanOrEqual(2);
    cues.forEach((c, i) => expect(c.t).toBeCloseTo(playable(sb)[i + 1]!.start, 9));
  });
});

describe('the held closing card at the end of the file', () => {
  it('adds 0.3 seconds of the last picture (the sound ends up to 25 ms after the picture; measured on a real file: 903 frames, 30.117 s of audio), so the file never ends on a black frame, and the film is still as long as it was told', async () => {
    const { filmFrameCount, frameCount, TAIL_HOLD_S, frameAt } = await import('./timeline');
    expect(TAIL_HOLD_S).toBe(0.3);
    expect(filmFrameCount(30)).toBe(frameCount(30) + 9);
    // the frames past the end show exactly what the last second shows (the time is clamped to the film)
    const sb = { duration: 4, scenes: [{ on: true, kind: 'card', start: 0, end: 4 } as never] };
    expect(frameAt(sb, 4.4).t).toBe(4);
    expect(frameAt(sb, 4.4).index).toBe(frameAt(sb, 3.9).index);
  });
});
