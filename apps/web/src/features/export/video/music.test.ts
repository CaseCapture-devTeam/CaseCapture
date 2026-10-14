import { describe, expect, it } from 'vitest';
import { MOODS, MUSIC_RATE, PEAK, fitTempo, isMood, midiToHz, scoreOf, synthesize, synthesizeAsync, type MusicCue, type MusicPlan, type RealMood } from './music';

const REAL: RealMood[] = ['calm', 'uplifting', 'cinematic', 'energetic'];
const CUES: MusicCue[] = [{ t: 2.6 }, { t: 7.1 }, { t: 12.4 }, { t: 15.9, big: true }, { t: 19.3, big: true }];
const plan = (mood: RealMood, duration = 8, cues: readonly MusicCue[] = [{ t: 2.6 }, { t: 5.2, big: true }]): MusicPlan => ({ mood, duration, cues });

const rms = (a: Float32Array, from = 0, to = a.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i]! * a[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};

describe('the five moods', () => {
  it('are calm, uplifting, cinematic, energetic and none', () => {
    expect([...MOODS]).toEqual(['calm', 'uplifting', 'cinematic', 'energetic', 'none']);
    expect(MOODS.every(isMood)).toBe(true);
    expect(isMood('loud')).toBe(false);
  });

  for (const mood of REAL) {
    it(`${mood}: makes audio of exactly the right length, loud enough, never over the top, in both channels`, () => {
      const pcm = synthesize(plan(mood, 6));
      expect(pcm.sampleRate).toBe(MUSIC_RATE);
      expect(pcm.left.length).toBe(Math.round(6 * MUSIC_RATE));
      expect(pcm.right.length).toBe(pcm.left.length);
      expect(pcm.seconds).toBeCloseTo(6, 3);
      let peak = 0;
      for (let i = 0; i < pcm.left.length; i++) peak = Math.max(peak, Math.abs(pcm.left[i]!), Math.abs(pcm.right[i]!));
      expect(peak).toBeLessThanOrEqual(PEAK + 1e-4);
      expect(peak).toBeGreaterThan(PEAK - 0.02);
      const mid = Math.round(3 * MUSIC_RATE);
      expect(rms(pcm.left, mid, mid + MUSIC_RATE)).toBeGreaterThan(0.01);
      expect(rms(pcm.right, mid, mid + MUSIC_RATE)).toBeGreaterThan(0.01);
      expect(Number.isFinite(pcm.left.reduce((a, b) => a + b, 0))).toBe(true);
    });

    it(`${mood}: fades in from silence and fades out to silence`, () => {
      const pcm = synthesize(plan(mood, 8));
      expect(Math.abs(pcm.left[0]!)).toBeLessThan(0.01);
      expect(Math.abs(pcm.left[pcm.left.length - 1]!)).toBeLessThan(0.01);
      const n = pcm.left.length;
      expect(rms(pcm.left, n - Math.round(0.3 * MUSIC_RATE))).toBeLessThan(rms(pcm.left, Math.round(3 * MUSIC_RATE), Math.round(4 * MUSIC_RATE)));
    });

    it(`${mood}: is the very same sound every time (the recorder path and the WebCodecs path hear the same bed)`, () => {
      const a = synthesize(plan(mood, 4));
      const b = synthesize(plan(mood, 4));
      expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true);
      expect(Buffer.from(a.right.buffer).equals(Buffer.from(b.right.buffer))).toBe(true);
    });
  }

  it('the moods sound different from each other', () => {
    const sounds = REAL.map((m) => synthesize(plan(m, 4)).left);
    for (let i = 0; i < sounds.length; i++) {
      for (let j = i + 1; j < sounds.length; j++) {
        let diff = 0;
        for (let k = 0; k < sounds[i]!.length; k += 97) diff += Math.abs(sounds[i]![k]! - sounds[j]![k]!);
        expect(diff, `${REAL[i]} vs ${REAL[j]}`).toBeGreaterThan(1);
      }
    }
  });

  it('an energetic bed is busier than a calm one (more notes, faster)', () => {
    const calm = scoreOf(plan('calm', 20));
    const energetic = scoreOf(plan('energetic', 20));
    expect(energetic.events.length).toBeGreaterThan(calm.events.length * 3);
    expect(energetic.bpm).toBeGreaterThan(calm.bpm);
  });

  it('works at another sample rate too (an audio encoder that wants 48 kHz)', () => {
    const pcm = synthesize(plan('calm', 2), 48000);
    expect(pcm.left.length).toBe(96000);
    expect(pcm.sampleRate).toBe(48000);
  });

  it('makes the bed in slices that let the screen breathe, and cancels', async () => {
    let yields = 0;
    let clock = 0;
    const pacing = { now: () => (clock += 20), yieldNow: async () => void yields++ };
    const pcm = await synthesizeAsync(plan('uplifting', 3), { pacing });
    expect(yields).toBeGreaterThan(2);
    expect(pcm.left.length).toBe(Math.round(3 * MUSIC_RATE));
    // the very same sound as the all-at-once version
    expect(Buffer.from(pcm.left.buffer).equals(Buffer.from(synthesize(plan('uplifting', 3)).left.buffer))).toBe(true);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(synthesizeAsync(plan('calm', 3), { pacing, signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('makes a 90 second bed in a few seconds at most', () => {
    const t0 = Date.now();
    const pcm = synthesize({ mood: 'energetic', duration: 90, cues: Array.from({ length: 30 }, (_, i) => ({ t: 3 + i * 2.9 })) });
    expect(pcm.left.length).toBe(90 * MUSIC_RATE);
    expect(Date.now() - t0).toBeLessThan(20000);
  }, 30000);
});

describe('the score: tempo and cue points', () => {
  it('chooses a tempo inside the mood’s range', () => {
    const range: Record<RealMood, [number, number]> = { calm: [58, 72], uplifting: [96, 112], cinematic: [56, 76], energetic: [118, 132] };
    for (const m of REAL) {
      const bpm = fitTempo(m, CUES);
      expect(bpm).toBeGreaterThanOrEqual(range[m][0]);
      expect(bpm).toBeLessThanOrEqual(range[m][1]);
      expect(scoreOf({ mood: m, duration: 22, cues: CUES }).bpm).toBe(bpm);
    }
  });

  it('chooses the tempo that puts the cuts closest to the beat', () => {
    for (const m of REAL) {
      const bpm = fitTempo(m, CUES);
      const cost = (b: number) => CUES.reduce((a, c) => a + Math.abs(c.t / (30 / b) - Math.round(c.t / (30 / b))) * (c.big ? 2 : 1), 0);
      const [lo, hi] = { calm: [58, 72], uplifting: [96, 112], cinematic: [56, 76], energetic: [118, 132] }[m];
      for (let b = lo; b <= hi; b += 0.5) expect(cost(bpm)).toBeLessThanOrEqual(cost(b) + 1e-9);
    }
    // a film with no cuts gets the middle of the range
    expect(fitTempo('calm', [])).toBe(65);
  });

  it('puts an accent exactly on every cut, and a rise into the big moments', () => {
    for (const m of REAL) {
      const { events } = scoreOf({ mood: m, duration: 22, cues: CUES });
      const accent = m === 'cinematic' ? 'boom' : m === 'energetic' ? 'crash' : 'bell';
      for (const c of CUES) {
        const hit = events.find((e) => e.voice === accent && Math.abs(e.t - c.t) < 0.05);
        expect(hit, `${m}: ${accent} at ${c.t}`).toBeDefined();
      }
      const risers = events.filter((e) => e.voice === 'riser');
      expect(risers).toHaveLength(CUES.filter((c) => c.big).length);
      for (const r of risers) expect(CUES.some((c) => c.big && Math.abs(r.t + r.dur - c.t) < 0.01)).toBe(true);
    }
  });

  it('a big moment is louder than an ordinary cut', () => {
    const { events } = scoreOf({ mood: 'cinematic', duration: 22, cues: CUES });
    const at = (t: number) => events.find((e) => e.voice === 'boom' && Math.abs(e.t - t) < 0.01)!;
    expect(at(15.9).vel).toBeGreaterThan(at(7.1).vel);
  });

  it('is sorted by time and is the same score every time', () => {
    const a = scoreOf({ mood: 'uplifting', duration: 22, cues: CUES });
    expect(a.events.map((e) => e.t)).toEqual([...a.events.map((e) => e.t)].sort((x, y) => x - y));
    expect(scoreOf({ mood: 'uplifting', duration: 22, cues: CUES })).toEqual(a);
  });

  it('turns a note number into a pitch', () => {
    expect(midiToHz(69)).toBeCloseTo(440);
    expect(midiToHz(57)).toBeCloseTo(220);
  });
});
