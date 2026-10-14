/**
 * THE MUSIC BED, made by the device itself with Web Audio (no audio file is downloaded or stored): a soft pad of sine and slightly detuned triangle waves on two chords
 * (A minor 9 changing to F major 7 about half-way), a slow tremolo, a low-pass filter and a gentle echo, with a few quiet chimes where scenes begin.
 * It plays into a stream the recorder takes as the film's sound. Pure scheduling: the nodes are created and timed here, nothing is read from the network.
 */

export interface MusicPlan {
  /** Film length in seconds. */
  duration: number;
  /** Seconds where a chime sounds (scene starts after the first, and the glint). */
  chimes: number[];
}

const A_MINOR_9 = [220, 261.63, 329.63, 392, 110];
const F_MAJOR_7 = [174.61, 220, 261.63, 329.63, 87.31];
const CHIME_NOTES = [659.25, 783.99, 880, 987.77];

/** The seconds the pad needs to fade in and out. */
export const FADE_IN = 1.6;
export const FADE_OUT = 2.2;
/** How loud the bed is under the film (a quiet bed: it is heard, never in the way of someone talking over it). */
export const LEVEL = 0.6;

/** The notes of the pad: which chord at which second. Pure, for tests. */
export function chordAt(plan: Pick<MusicPlan, 'duration'>, t: number): readonly number[] {
  return t < plan.duration * 0.47 ? A_MINOR_9 : F_MAJOR_7;
}

export interface Music {
  /** The sound as a stream for the recorder. */
  stream: MediaStream;
  /** Start playing now (call it at the moment the film starts). */
  start(): void;
  /** Stop the sound and free everything. */
  stop(): void;
  pause(): void;
  resume(): void;
}

/**
 * Build the music for `plan` on an audio context the caller created inside the dentist's tap (a phone only lets sound start from a tap). The sound is routed only to the
 * recorder's stream, never to the speakers, so making the video is silent.
 */
export function makeMusic(ac: AudioContext, plan: MusicPlan): Music {
  const dest = ac.createMediaStreamDestination();
  const master = ac.createGain();
  master.gain.value = 0;
  const low = ac.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 1800;
  // a gentle echo: a delay that feeds back a little of itself
  const delay = ac.createDelay(1);
  delay.delayTime.value = 0.42;
  const feedback = ac.createGain();
  feedback.gain.value = 0.32;
  const wet = ac.createGain();
  wet.gain.value = 0.35;
  master.connect(low);
  low.connect(dest);
  low.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  wet.connect(dest);
  // slow tremolo on the pad
  const tremolo = ac.createGain();
  tremolo.gain.value = 0.85;
  const lfo = ac.createOscillator();
  lfo.frequency.value = 0.18;
  const lfoDepth = ac.createGain();
  lfoDepth.gain.value = 0.15;
  lfo.connect(lfoDepth);
  lfoDepth.connect(tremolo.gain);
  tremolo.connect(master);

  const oscs: OscillatorNode[] = [lfo];
  /** The note each pad voice glides to when the chord changes. */
  const glideTo = new Map<OscillatorNode, number>();
  const half = plan.duration * 0.47;
  A_MINOR_9.forEach((f, i) => {
    const bass = i === 4;
    for (const type of ['sine', 'triangle'] as const) {
      const det = type === 'triangle' ? 1.004 : 1;
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = f * det;
      const g = ac.createGain();
      g.gain.value = type === 'sine' ? (bass ? 0.16 : 0.1) : 0.035;
      o.connect(g);
      g.connect(tremolo);
      oscs.push(o);
      glideTo.set(o, F_MAJOR_7[i]! * det);
    }
  });

  const chime = (when: number, note: number) => {
    const o = ac.createOscillator();
    o.type = 'sine';
    o.frequency.value = note;
    const g = ac.createGain();
    g.gain.value = 0;
    o.connect(g);
    g.connect(master);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(0.05, when + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 1.1);
    o.start(when);
    o.stop(when + 1.2);
    return o;
  };

  let started = false;
  let stopped = false;
  return {
    stream: dest.stream,
    start() {
      if (started || stopped) return;
      started = true;
      void ac.resume();
      const now = ac.currentTime + 0.05;
      master.gain.setValueAtTime(0, now);
      master.gain.linearRampToValueAtTime(LEVEL, now + FADE_IN);
      master.gain.setValueAtTime(LEVEL, now + Math.max(FADE_IN, plan.duration - FADE_OUT));
      master.gain.linearRampToValueAtTime(0, now + plan.duration);
      for (const o of oscs) {
        const to = glideTo.get(o);
        if (to !== undefined) o.frequency.setTargetAtTime(to, now + half, 0.6);
        o.start(now);
        o.stop(now + plan.duration + 0.3);
      }
      plan.chimes.forEach((t, i) => oscs.push(chime(now + t, CHIME_NOTES[i % CHIME_NOTES.length]!)));
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          /* already stopped */
        }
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
