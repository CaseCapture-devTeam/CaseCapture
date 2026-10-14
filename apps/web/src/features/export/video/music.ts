import type { MusicMood } from './types';

/**
 * THE MUSIC BEDS, made by the device itself (no audio file is downloaded or stored). A mood is a small score: chords, a groove and a few accents, played by simple
 * voices (a pad, a pluck, a bell, a bass, a soft kick, a hat) that are calculated sample by sample, then given a touch of echo and room, a fade in and a fade out.
 *
 * Everything here is plain arithmetic on numbers, no Web Audio nodes: the same score always gives the same samples, so the film made with WebCodecs (the samples are
 * encoded as AAC) and the film made live with the browser's recorder (the samples are played into the recorder) have the very same sound, and a test can listen to it.
 * The score is TEMPO-AWARE: the tempo is chosen inside the mood's range so the cuts of the film fall on the beat, and an accent sounds exactly where a scene begins.
 */

export const MUSIC_RATE = 44100;
export const MOODS: readonly MusicMood[] = ['calm', 'uplifting', 'cinematic', 'energetic', 'none'];
export const DEFAULT_MOOD: MusicMood = 'calm';
export type RealMood = Exclude<MusicMood, 'none'>;

export const isMood = (x: unknown): x is MusicMood => typeof x === 'string' && (MOODS as readonly string[]).includes(x);

/** A moment where the film cuts to a new scene; `big` marks the moments that deserve more (the new smile, the before / after). */
export interface MusicCue {
  t: number;
  big?: boolean;
}

export interface MusicPlan {
  mood: RealMood;
  /** Film length in seconds. */
  duration: number;
  cues: readonly MusicCue[];
}

export type Voice = 'pad' | 'strings' | 'pluck' | 'bell' | 'bass' | 'kick' | 'boom' | 'hat' | 'openhat' | 'clap' | 'riser' | 'crash' | 'stab' | 'drone';

export interface NoteEvent {
  /** Seconds. */
  t: number;
  /** Seconds the note is held (it rings on past this for its own release). */
  dur: number;
  voice: Voice;
  /** Hz; not used by the noise voices. */
  freq: number;
  /** 0..1 */
  vel: number;
  /** -1 left .. 1 right. */
  pan: number;
}

interface MoodSpec {
  bpm: [number, number];
  /** Cut-off of the low-pass over the whole mix. */
  lowpass: number;
  /** The echo: its time in beats, how much comes back, how loud it is. */
  echo: { beats: number; feedback: number; wet: number };
  /** The room: 0 = dry. */
  room: number;
  fadeIn: number;
  fadeOut: number;
}

const SPECS: Record<RealMood, MoodSpec> = {
  calm: { bpm: [58, 72], lowpass: 2600, echo: { beats: 0.75, feedback: 0.34, wet: 0.3 }, room: 0.32, fadeIn: 1.6, fadeOut: 2.4 },
  uplifting: { bpm: [96, 112], lowpass: 7000, echo: { beats: 0.75, feedback: 0.3, wet: 0.2 }, room: 0.2, fadeIn: 1.0, fadeOut: 2.0 },
  cinematic: { bpm: [56, 76], lowpass: 3200, echo: { beats: 1, feedback: 0.4, wet: 0.24 }, room: 0.5, fadeIn: 2.4, fadeOut: 3.0 },
  energetic: { bpm: [118, 132], lowpass: 9000, echo: { beats: 0.75, feedback: 0.24, wet: 0.16 }, room: 0.12, fadeIn: 0.5, fadeOut: 1.6 },
};

/** The loudest sample of the finished bed (a quiet bed: it is heard, never in the way). */
export const PEAK = 0.7;

export const midiToHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** The tempo in the mood's range whose beat grid (with half beats) the cuts fall closest to. */
export function fitTempo(mood: RealMood, cues: readonly MusicCue[]): number {
  const [lo, hi] = SPECS[mood].bpm;
  if (cues.length === 0) return Math.round((lo + hi) / 2);
  let best = lo;
  let bestCost = Infinity;
  for (let bpm = lo; bpm <= hi + 1e-9; bpm += 0.5) {
    const half = 30 / bpm;
    let cost = 0;
    for (const c of cues) {
      const k = c.t / half;
      cost += Math.abs(k - Math.round(k)) * (c.big ? 2 : 1);
    }
    if (cost < bestCost - 1e-9) {
      bestCost = cost;
      best = bpm;
    }
  }
  return best;
}

// ----------------------------------------------------------------------------------------------------------------- the score

/** A tiny deterministic random number (so the same score always makes the same sound). */
function rng(seed: number): () => number {
  let s = (seed ^ 0x9e3779b9) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

interface Chord {
  /** The notes of the chord (MIDI), played together. */
  notes: number[];
  bass: number;
}

const CHORDS: Record<RealMood, Chord[]> = {
  calm: [
    { notes: [57, 60, 64, 67], bass: 45 },
    { notes: [53, 57, 60, 64], bass: 41 },
    { notes: [60, 64, 67, 71], bass: 48 },
    { notes: [55, 59, 62, 64], bass: 43 },
  ],
  uplifting: [
    { notes: [60, 64, 67], bass: 48 },
    { notes: [55, 59, 62], bass: 43 },
    { notes: [57, 60, 64], bass: 45 },
    { notes: [53, 57, 60], bass: 41 },
  ],
  cinematic: [
    { notes: [50, 53, 57, 62], bass: 38 },
    { notes: [46, 50, 53, 58], bass: 34 },
    { notes: [43, 46, 50, 55], bass: 31 },
    { notes: [45, 49, 52, 57], bass: 33 },
  ],
  energetic: [
    { notes: [57, 60, 64], bass: 45 },
    { notes: [53, 57, 60], bass: 41 },
    { notes: [60, 64, 67], bass: 48 },
    { notes: [55, 59, 62], bass: 43 },
  ],
};

/** Beats in one chord of each mood. */
const CHORD_BEATS: Record<RealMood, number> = { calm: 8, uplifting: 4, cinematic: 8, energetic: 4 };

/**
 * The notes of a mood for a film: the chords and the groove on a beat grid, plus an accent exactly on every cut. Sorted by time. Pure.
 */
export function scoreOf(plan: MusicPlan): { events: NoteEvent[]; bpm: number } {
  const { mood, duration } = plan;
  const bpm = fitTempo(mood, plan.cues);
  const beat = 60 / bpm;
  const chords = CHORDS[mood];
  const per = CHORD_BEATS[mood];
  const rand = rng(Math.round(bpm * 10) + mood.length * 977);
  const ev: NoteEvent[] = [];
  const add = (t: number, dur: number, voice: Voice, freq: number, vel: number, pan = 0) => {
    if (t < duration + 0.5) ev.push({ t, dur, voice, freq, vel, pan });
  };
  const beats = Math.ceil(duration / beat) + 1;
  const chordAt = (b: number): Chord => chords[Math.floor(b / per) % chords.length]!;

  // the pads (or strings) hold each chord, a little longer than the chord so they join
  for (let b = 0; b < beats; b += per) {
    const ch = chordAt(b);
    const t = b * beat;
    const hold = per * beat + (mood === 'cinematic' ? 1.6 : 0.8);
    ch.notes.forEach((m, i) => add(t, hold, mood === 'cinematic' ? 'strings' : 'pad', midiToHz(m), mood === 'energetic' ? 0.5 : mood === 'uplifting' ? 0.6 : 0.85, (i - 1.5) * 0.28));
    if (mood === 'calm' || mood === 'cinematic') add(t, hold, 'drone', midiToHz(ch.bass), 0.9, 0);
  }

  if (mood === 'calm') {
    // a soft pluck on every second beat, climbing through the chord
    for (let b = 0; b < beats; b += 2) {
      const ch = chordAt(b);
      const note = ch.notes[Math.floor(b / 2) % ch.notes.length]! + 12;
      add(b * beat, beat * 1.6, 'pluck', midiToHz(note), 0.32, 0.25 - rand() * 0.5);
    }
  }
  if (mood === 'uplifting') {
    for (let b = 0; b < beats * 2; b++) {
      const t = (b * beat) / 2;
      const ch = chordAt(b / 2);
      const order = [0, 1, 2, 1, 2, 1, 0, 2];
      const note = ch.notes[order[b % order.length]! % ch.notes.length]! + 12;
      add(t, beat * 0.5, 'pluck', midiToHz(note), b % 2 === 0 ? 0.52 : 0.4, ((b % 4) - 1.5) * 0.18);
      if (b % 2 === 1) add(t, 0.05, 'hat', 0, 0.2, 0.3);
    }
    for (let b = 0; b < beats; b += 2) add(b * beat, beat * 1.4, 'bass', midiToHz(chordAt(b).bass), 0.62);
  }
  if (mood === 'cinematic') {
    // a slow pulse on the first beat of every bar
    for (let b = 0; b < beats; b += 4) add(b * beat, beat, 'boom', midiToHz(chordAt(b).bass + 12), 0.34);
  }
  if (mood === 'energetic') {
    for (let b = 0; b < beats; b++) {
      const t = b * beat;
      add(t, 0.2, 'kick', 50, 0.95);
      add(t + beat / 2, 0.05, 'hat', 0, 0.3, 0.2);
      add(t, 0.04, 'hat', 0, 0.16, -0.2);
      if (b % 2 === 1) add(t, 0.15, 'clap', 0, 0.5);
      const ch = chordAt(b);
      add(t, beat * 0.45, 'bass', midiToHz(ch.bass), 0.7);
      add(t + beat / 2, beat * 0.35, 'bass', midiToHz(ch.bass + (b % 4 === 3 ? 7 : 12)), 0.5);
      if (b % 4 === 1 || b % 4 === 3) ch.notes.forEach((m, i) => add(t + beat * 0.75, beat * 0.2, 'stab', midiToHz(m + 12), 0.4, (i - 1) * 0.3));
    }
  }

  // an accent exactly where a scene begins, and a rise into the big moments
  const pent = [0, 2, 4, 7, 9];
  plan.cues.forEach((c, i) => {
    const ch = chordAt(c.t / beat);
    const root = ch.notes[0]! + 12 * (c.big ? 2 : 1);
    const note = root + pent[(i * 2) % pent.length]!;
    if (mood === 'calm' || mood === 'uplifting') add(c.t + 0.02, 1.2, 'bell', midiToHz(note + 12), c.big ? 0.6 : 0.42, i % 2 ? 0.35 : -0.35);
    if (mood === 'cinematic') {
      add(c.t, 1.6, 'boom', midiToHz(ch.bass), c.big ? 1 : 0.62);
      add(c.t + 0.02, 1.6, 'bell', midiToHz(note + 12), c.big ? 0.4 : 0.22, i % 2 ? 0.4 : -0.4);
    }
    if (mood === 'energetic') {
      add(c.t, 0.25, 'kick', 46, 1);
      add(c.t, 0.9, 'crash', 0, c.big ? 0.8 : 0.45);
    }
    if (c.big && c.t > 1.2) add(Math.max(0, c.t - 1.5), 1.5, 'riser', 0, mood === 'energetic' ? 0.55 : 0.42);
  });
  ev.sort((a, b) => a.t - b.t || a.freq - b.freq);
  return { events: ev, bpm };
}

// ----------------------------------------------------------------------------------------------------------------- the voices

const TABLE = 2048;
const SINE = new Float32Array(TABLE + 1);
const TRI = new Float32Array(TABLE + 1);
const SAW = new Float32Array(TABLE + 1);
for (let i = 0; i <= TABLE; i++) {
  const p = i / TABLE;
  SINE[i] = Math.sin(2 * Math.PI * p);
  TRI[i] = 1 - 4 * Math.abs(((p + 0.25) % 1) - 0.5);
  // a saw built from its first 7 harmonics (soft enough not to alias at the notes used)
  let v = 0;
  for (let h = 1; h <= 7; h++) v += Math.sin(2 * Math.PI * p * h) / h;
  SAW[i] = v * 0.62;
}
const lookup = (table: Float32Array, phase: number): number => {
  const x = (phase - Math.floor(phase)) * TABLE;
  const i = x | 0;
  return table[i]! + (table[i + 1]! - table[i]!) * (x - i);
};

interface Out {
  l: Float32Array;
  r: Float32Array;
  rate: number;
}

/** Mix one note into the buffers. */
function render(e: NoteEvent, out: Out, noise: () => number): void {
  const { rate } = out;
  const gl = Math.cos(((e.pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((e.pan + 1) * Math.PI) / 4);
  const start = Math.round(e.t * rate);
  const put = (i: number, v: number) => {
    const k = start + i;
    if (k < 0 || k >= out.l.length) return;
    out.l[k]! += v * gl;
    out.r[k]! += v * gr;
  };
  const f = e.freq;
  const dt = 1 / rate;

  switch (e.voice) {
    case 'pad':
    case 'strings':
    case 'drone': {
      const attack = e.voice === 'strings' ? 2.4 : e.voice === 'drone' ? 2 : 1.3;
      const release = e.voice === 'drone' ? 1.6 : 1.1;
      const n = Math.round((e.dur + release) * rate);
      const level = (e.voice === 'drone' ? 0.1 : e.voice === 'strings' ? 0.075 : 0.085) * e.vel;
      let p1 = 0;
      let p2 = 0;
      let lowpass = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        const env = Math.min(1, t / attack) * (t < e.dur ? 1 : Math.max(0, 1 - (t - e.dur) / release));
        p1 += f * dt;
        p2 += f * 1.0045 * dt;
        const raw = e.voice === 'strings' ? lookup(SAW, p1) * 0.6 + lookup(SAW, p2) * 0.6 : lookup(SINE, p1) + lookup(TRI, p2) * 0.4;
        // strings are warmed by a one-pole low-pass that opens with the note
        lowpass += (raw - lowpass) * (e.voice === 'strings' ? 0.06 + 0.1 * Math.min(1, t / attack) : 1);
        put(i, lowpass * env * env * level);
      }
      break;
    }
    case 'pluck': {
      const n = Math.round(Math.max(0.5, e.dur + 0.3) * rate);
      const tau = 0.22;
      let p = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        p += f * dt;
        const env = Math.min(1, t / 0.006) * Math.exp(-t / tau);
        put(i, (lookup(TRI, p) * 0.7 + lookup(SINE, p * 2) * 0.25) * env * 0.16 * e.vel);
      }
      break;
    }
    case 'bell': {
      const n = Math.round(2.6 * rate);
      let p1 = 0;
      let p2 = 0;
      let p3 = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        p1 += f * dt;
        p2 += f * 2.0 * dt;
        p3 += f * 3.01 * dt;
        const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.7);
        put(i, (lookup(SINE, p1) + lookup(SINE, p2) * 0.35 * Math.exp(-t / 0.35) + lookup(SINE, p3) * 0.18 * Math.exp(-t / 0.2)) * env * 0.11 * e.vel);
      }
      break;
    }
    case 'bass': {
      const n = Math.round((e.dur + 0.25) * rate);
      let p = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        p += f * dt;
        const env = Math.min(1, t / 0.008) * Math.exp(-t / Math.max(0.18, e.dur * 0.7));
        put(i, (lookup(SINE, p) + lookup(SINE, p * 2) * 0.22) * env * 0.26 * e.vel);
      }
      break;
    }
    case 'kick':
    case 'boom': {
      const long = e.voice === 'boom';
      const n = Math.round((long ? 1.8 : 0.4) * rate);
      const f0 = long ? Math.max(30, f) * 1.6 : 125;
      const f1 = long ? Math.max(26, f) : Math.max(40, f);
      let p = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        const fr = f1 + (f0 - f1) * Math.exp(-t / (long ? 0.06 : 0.028));
        p += fr * dt;
        const env = Math.min(1, t / 0.002) * Math.exp(-t / (long ? 0.55 : 0.11));
        put(i, lookup(SINE, p) * env * (long ? 0.34 : 0.4) * e.vel);
      }
      break;
    }
    case 'hat':
    case 'openhat':
    case 'crash': {
      const tau = e.voice === 'hat' ? 0.025 : e.voice === 'openhat' ? 0.12 : 0.55;
      const n = Math.round(Math.min(2, tau * 7) * rate);
      let prev = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        const w = noise() * 2 - 1;
        // a high-pass: the difference between neighbouring noise samples
        const hp = w - prev;
        prev = w;
        put(i, hp * Math.exp(-t / tau) * (e.voice === 'crash' ? 0.12 : 0.09) * e.vel);
      }
      break;
    }
    case 'clap': {
      const n = Math.round(0.28 * rate);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        const w = noise() * 2 - 1;
        lp += (w - lp) * 0.35;
        const bursts = Math.exp(-((t % 0.011) / 0.004)) * (t < 0.033 ? 1 : 0.0) + Math.exp(-t / 0.07);
        put(i, lp * bursts * 0.2 * e.vel);
      }
      break;
    }
    case 'riser': {
      const n = Math.round(e.dur * rate);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const w = noise() * 2 - 1;
        lp += (w - lp) * (0.015 + 0.4 * t * t);
        put(i, lp * t * t * 0.34 * e.vel);
      }
      break;
    }
    case 'stab': {
      const n = Math.round((e.dur + 0.2) * rate);
      let p1 = 0;
      let p2 = 0;
      for (let i = 0; i < n; i++) {
        const t = i * dt;
        p1 += f * dt;
        p2 += f * 1.006 * dt;
        const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.11);
        put(i, (lookup(SAW, p1) + lookup(SAW, p2)) * 0.5 * env * 0.07 * e.vel);
      }
      break;
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------- the mix

/** The finished sound: two channels of samples between -1 and 1. */
export interface Pcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** Seconds. */
  seconds: number;
  bpm: number;
}

/** How long the work may run before it gives the screen a moment (milliseconds). */
const SLICE_MS = 12;

/** A moment for the browser to draw and handle taps; a stand-in clock and yield make the work testable. */
export interface Pacing {
  now: () => number;
  yieldNow: () => Promise<void>;
}

const REAL_PACING: Pacing = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  yieldNow: () => new Promise<void>((r) => setTimeout(r, 0)),
};

/** The reverb: four combs and two all-passes per side, small and bright enough for a short bed. */
class Room {
  private readonly combs: { buf: Float32Array; i: number; store: number }[][];
  private readonly alls: { buf: Float32Array; i: number }[][];
  constructor(rate: number, private readonly feedback: number, private readonly damp: number) {
    const k = rate / 44100;
    const mk = (n: number) => new Float32Array(Math.round(n * k));
    const combLens = [1116, 1188, 1277, 1356];
    const allLens = [556, 441];
    this.combs = [0, 1].map((side) => combLens.map((n) => ({ buf: mk(n + side * 23), i: 0, store: 0 })));
    this.alls = [0, 1].map((side) => allLens.map((n) => ({ buf: mk(n + side * 23), i: 0 })));
  }
  /** One sample in, one sample out for a side. */
  tick(side: 0 | 1, x: number): number {
    const input = x * 0.03;
    let sum = 0;
    for (const c of this.combs[side]!) {
      const y = c.buf[c.i]!;
      c.store = y * (1 - this.damp) + c.store * this.damp;
      c.buf[c.i] = input + c.store * this.feedback;
      c.i = (c.i + 1) % c.buf.length;
      sum += y;
    }
    for (const a of this.alls[side]!) {
      const y = a.buf[a.i]!;
      const out = -sum + y;
      a.buf[a.i] = sum + y * 0.5;
      a.i = (a.i + 1) % a.buf.length;
      sum = out;
    }
    return sum;
  }
}

function* mixSteps(plan: MusicPlan, rate: number): Generator<void, Pcm, void> {
  const spec = SPECS[plan.mood];
  const total = Math.max(1, Math.round(plan.duration * rate));
  const { events, bpm } = scoreOf(plan);
  const dry: Out = { l: new Float32Array(total), r: new Float32Array(total), rate };
  const noise = rng(7);
  for (const e of events) {
    render(e, dry, noise);
    yield;
  }

  // the echo and the room, then the low-pass and the fades, block by block
  const beat = 60 / bpm;
  const delaySamples = Math.max(1, Math.round(spec.echo.beats * beat * rate));
  const dl = new Float32Array(delaySamples);
  const dr = new Float32Array(delaySamples);
  const room = new Room(rate, 0.74 + spec.room * 0.12, 0.35);
  const cut = 1 - Math.exp((-2 * Math.PI * spec.lowpass) / rate);
  let lpl = 0;
  let lpr = 0;
  let di = 0;
  const fadeInN = Math.round(spec.fadeIn * rate);
  const fadeOutN = Math.round(spec.fadeOut * rate);
  let peak = 0;
  const BLOCK = 8192;
  for (let s = 0; s < total; s++) {
    // ping-pong echo: the left echo feeds the right one and back
    const el = dl[di]!;
    const er = dr[di]!;
    const xl = dry.l[s]!;
    const xr = dry.r[s]!;
    dl[di] = xl + er * spec.echo.feedback;
    dr[di] = xr + el * spec.echo.feedback;
    di = (di + 1) % delaySamples;
    const ml = xl + el * spec.echo.wet;
    const mr = xr + er * spec.echo.wet;
    const mono = (ml + mr) * 0.5;
    const rl = spec.room > 0 ? room.tick(0, mono) * spec.room : 0;
    const rr = spec.room > 0 ? room.tick(1, mono) * spec.room : 0;
    lpl += (ml + rl - lpl) * cut;
    lpr += (mr + rr - lpr) * cut;
    const fin = s < fadeInN ? s / fadeInN : 1;
    const fout = s > total - fadeOutN ? Math.max(0, (total - s) / fadeOutN) : 1;
    const g = fin * fin * (3 - 2 * fin) * (fout * fout * (3 - 2 * fout));
    // a soft clip keeps the loudest moments from ever going over
    const ol = Math.tanh(lpl * 1.4 * g);
    const or = Math.tanh(lpr * 1.4 * g);
    dry.l[s] = ol;
    dry.r[s] = or;
    const a = Math.max(Math.abs(ol), Math.abs(or));
    if (a > peak) peak = a;
    if (s % BLOCK === 0) yield;
  }
  const k = peak > 1e-6 ? PEAK / peak : 0;
  for (let s = 0; s < total; s++) {
    dry.l[s]! *= k;
    dry.r[s]! *= k;
    if (s % (BLOCK * 4) === 0) yield;
  }
  return { left: dry.l, right: dry.r, sampleRate: rate, seconds: total / rate, bpm };
}

/** The bed, all at once (tests, and small previews). */
export function synthesize(plan: MusicPlan, rate = MUSIC_RATE): Pcm {
  const it = mixSteps(plan, rate);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** The bed, made in slices so the page stays alive while it is made. `onProgress` is told 0..1 now and then. */
export async function synthesizeAsync(plan: MusicPlan, o: { rate?: number; pacing?: Pacing; signal?: AbortSignal; onProgress?: (fraction: number) => void } = {}): Promise<Pcm> {
  const pacing = o.pacing ?? REAL_PACING;
  const it = mixSteps(plan, o.rate ?? MUSIC_RATE);
  let last = pacing.now();
  let n = 0;
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    n++;
    if (o.signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    if (pacing.now() - last > SLICE_MS) {
      o.onProgress?.(Math.min(1, n / 4000));
      await pacing.yieldNow();
      last = pacing.now();
    }
  }
}

// ----------------------------------------------------------------------------------------------------------------- live playback (the recorder path)

export interface LiveMusic {
  /** The sound as a stream for the browser's recorder. */
  stream: MediaStream;
  /** Start playing now (call it at the moment the film starts). */
  start(): void;
  stop(): void;
  pause(): void;
  resume(): void;
}

/**
 * Play the finished bed into a stream the recorder takes as the film's sound. The sound goes only to that stream, never to the speakers, so making the video is silent.
 * `ac` is an audio context made inside the dentist's tap (a phone only lets sound start from a tap).
 */
export function playLive(ac: AudioContext, pcm: Pcm): LiveMusic {
  const dest = ac.createMediaStreamDestination();
  const buffer = ac.createBuffer(2, pcm.left.length, pcm.sampleRate);
  buffer.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.connect(dest);
  let started = false;
  let stopped = false;
  return {
    stream: dest.stream,
    start() {
      if (started || stopped) return;
      started = true;
      void ac.resume();
      src.start(ac.currentTime + 0.05);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      try {
        src.stop();
      } catch {
        /* never started, or already stopped */
      }
      void ac.close().catch(() => undefined);
    },
    pause() {
      void ac.suspend().catch(() => undefined);
    },
    resume() {
      void ac.resume().catch(() => undefined);
    },
  };
}
