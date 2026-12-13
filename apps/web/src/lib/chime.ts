/**
 * The app's two short sounds, made with the browser's own audio (no sound files to download):
 *  - `playChime`  : the soft two-note chime for a phone notification that arrives while CaseCapture is OPEN and in front. (When the app is closed the phone plays
 *                   its own notification sound; that one is not ours to choose.)
 *  - `playBeep`   : the single falling beep of the owner's support console.
 *
 * Browsers only allow sound after the person has touched the page, so the chime stays silent until `armChime` has seen a first tap, click or key press
 * (the signed-in app arms it once). Nothing here ever throws: a browser without audio, a blocked audio context or a closed page just means no sound.
 * The chime never plays twice within `CHIME_GAP_MS`, however many notifications arrive at once.
 */

/** A second chime within this long is dropped (two notifications in a burst make one sound, not a rattle). */
export const CHIME_GAP_MS = 2000;

let audio: AudioContext | null = null;
let armed = false;
let lastChimeAt = Number.NEGATIVE_INFINITY;
let disarm: (() => void) | null = null;

type AudioWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };

function context(): AudioContext | null {
  try {
    const w = window as AudioWindow;
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    const ctx = audio ?? new Ctor();
    audio = ctx;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
}

/** One soft note: a sine that rises quickly and fades away. */
function note(ctx: AudioContext, frequency: number, at: number, length: number, peak: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, at);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

/** The console's single falling beep (880 Hz down to 660 Hz). Plays whenever it is asked; the console keeps its own "has the person touched the page" rule. */
export function playBeep(): void {
  try {
    const ctx = context();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.18);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  } catch {
    /* no sound is not a problem */
  }
}

/**
 * Wait for the person's first tap, click or key press, then allow the chime. Safe to call again (one set of listeners). Returns a function that removes them
 * (the listeners also remove themselves after the first gesture).
 */
export function armChime(): () => void {
  if (armed || disarm) return disarm ?? (() => undefined);
  if (typeof window === 'undefined') return () => undefined;
  const events = ['pointerdown', 'keydown', 'touchstart'] as const;
  const off = () => {
    for (const e of events) window.removeEventListener(e, onGesture, true);
    disarm = null;
  };
  const onGesture = () => {
    armed = true;
    off();
    // Creating (and resuming) the audio context inside the gesture is what lets a later chime be heard.
    context();
  };
  for (const e of events) window.addEventListener(e, onGesture, { capture: true, passive: true });
  disarm = off;
  return off;
}

/** True once a gesture has been seen (the chime may sound). */
export const chimeArmed = (): boolean => armed;

/**
 * The notification chime: two soft notes. Returns true when it was started. Silent (false) before the first gesture, when the same sound played less than
 * `CHIME_GAP_MS` ago, and when the browser has no audio. `now` is the clock (a test passes its own).
 */
export function playChime(now: number = Date.now()): boolean {
  if (!armed) return false;
  if (now - lastChimeAt < CHIME_GAP_MS) return false;
  try {
    const ctx = context();
    if (!ctx) return false;
    lastChimeAt = now;
    const t = ctx.currentTime;
    note(ctx, 784, t, 0.28, 0.1); // G5
    note(ctx, 1175, t + 0.13, 0.4, 0.09); // D6
    return true;
  } catch {
    return false;
  }
}

/** For tests only: forget the gesture, the last chime and the audio context. */
export function resetChimeForTests(): void {
  disarm?.();
  armed = false;
  lastChimeAt = Number.NEGATIVE_INFINITY;
  audio = null;
}
