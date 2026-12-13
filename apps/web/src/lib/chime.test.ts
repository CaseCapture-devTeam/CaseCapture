import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHIME_GAP_MS, armChime, chimeArmed, playBeep, playChime, resetChimeForTests } from './chime';

/** A made-up audio system that only counts the notes. */
let created = 0;
let notes = 0;
let resumed = 0;
class FakeAudioContext {
  state = 'suspended';
  currentTime = 1;
  destination = {};
  constructor() {
    created += 1;
  }
  resume() {
    resumed += 1;
    return Promise.resolve();
  }
  createOscillator() {
    notes += 1;
    return {
      type: '',
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (n: unknown) => n,
      start: vi.fn(),
      stop: vi.fn(),
    };
  }
  createGain() {
    return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (n: unknown) => n };
  }
}

const tap = () => window.dispatchEvent(new Event('pointerdown'));

beforeEach(() => {
  created = notes = resumed = 0;
  resetChimeForTests();
  (window as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
});
afterEach(() => {
  resetChimeForTests();
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
});

describe('the notification chime', () => {
  it('stays silent until the person has touched the page, then sounds (two soft notes)', () => {
    armChime();
    expect(chimeArmed()).toBe(false);
    expect(playChime(10_000)).toBe(false);
    expect(notes).toBe(0);
    tap();
    expect(chimeArmed()).toBe(true);
    // the audio context is made inside the gesture, so a later chime can be heard
    expect(created).toBe(1);
    expect(resumed).toBe(1);
    expect(playChime(20_000)).toBe(true);
    expect(notes).toBe(2);
  });

  it('is armed by a key press or a touch as well', () => {
    for (const type of ['keydown', 'touchstart']) {
      resetChimeForTests();
      armChime();
      window.dispatchEvent(new Event(type));
      expect(chimeArmed(), type).toBe(true);
    }
  });

  it('never plays twice within two seconds, however many notifications arrive; after that it plays again', () => {
    armChime();
    tap();
    expect(playChime(100_000)).toBe(true);
    expect(playChime(100_000 + 1)).toBe(false);
    expect(playChime(100_000 + CHIME_GAP_MS - 1)).toBe(false);
    expect(notes).toBe(2);
    expect(playChime(100_000 + CHIME_GAP_MS)).toBe(true);
    expect(notes).toBe(4);
  });

  it('listens once: arming again adds no second set of listeners, and the listeners go away after the first gesture', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    armChime();
    const first = add.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    armChime();
    expect(add.mock.calls.length).toBe(first);
    tap();
    expect(remove.mock.calls.length).toBeGreaterThanOrEqual(first);
    add.mockRestore();
    remove.mockRestore();
  });

  it('the function armChime returns removes the listeners (the app went away before any tap)', () => {
    const off = armChime();
    off();
    tap();
    expect(chimeArmed()).toBe(false);
  });

  it('never throws and just stays silent when the browser has no audio, or the audio system breaks', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    armChime();
    tap();
    expect(playChime(1)).toBe(false);
    (window as unknown as { AudioContext?: unknown }).AudioContext = class {
      constructor() {
        throw new Error('blocked');
      }
    };
    resetChimeForTests();
    armChime();
    tap();
    expect(() => playChime(50_000)).not.toThrow();
    expect(playChime(60_000)).toBe(false);
    expect(() => playBeep()).not.toThrow();
  });
});

describe('the console beep (moved here from the support inbox)', () => {
  it('plays one falling note whenever it is asked (the console keeps its own "has the person touched the page" rule)', () => {
    playBeep();
    expect(notes).toBe(1);
    playBeep();
    expect(notes).toBe(2);
    // and it shares the one audio context with the chime
    expect(created).toBe(1);
  });
});
