import { describe, expect, it } from 'vitest';
import { SCENE_COUNT, afterScene, autoShowDecision, parseLoop, parseScene, stepForKey, stepForSwipe, stepIndex } from './logic';

describe('deep links', () => {
  it('?scene=N is 1-based and falls back to the first scene', () => {
    expect(parseScene('1')).toBe(0);
    expect(parseScene('3')).toBe(2);
    expect(parseScene('5')).toBe(4);
    for (const bad of [null, undefined, '', '0', '6', '-1', '2.5', 'x']) expect(parseScene(bad)).toBe(0);
  });

  it('?loop=1 switches the recording mode on, nothing else does', () => {
    expect(parseLoop('1')).toBe(true);
    expect(parseLoop('true')).toBe(true);
    for (const off of [null, undefined, '', '0', 'false', 'yes']) expect(parseLoop(off)).toBe(false);
  });
});

describe('keys and swipes follow the reading direction', () => {
  it('English: right arrow forward, left arrow back', () => {
    expect(stepForKey('ArrowRight', 'ltr')).toBe('next');
    expect(stepForKey('ArrowLeft', 'ltr')).toBe('prev');
  });
  it('Arabic: mirrored', () => {
    expect(stepForKey('ArrowLeft', 'rtl')).toBe('next');
    expect(stepForKey('ArrowRight', 'rtl')).toBe('prev');
  });
  it('other keys do nothing', () => {
    expect(stepForKey('ArrowUp', 'ltr')).toBeNull();
    expect(stepForKey('Enter', 'rtl')).toBeNull();
  });
  it('a long sideways swipe steps; short or mostly vertical ones do not', () => {
    expect(stepForSwipe(-80, 5, 'ltr')).toBe('next');
    expect(stepForSwipe(80, 5, 'ltr')).toBe('prev');
    expect(stepForSwipe(80, 5, 'rtl')).toBe('next');
    expect(stepForSwipe(-80, 5, 'rtl')).toBe('prev');
    expect(stepForSwipe(-20, 0, 'ltr')).toBeNull();
    expect(stepForSwipe(-60, 90, 'ltr')).toBeNull();
  });
});

describe('moving through the scenes', () => {
  it('steps stop at both ends (the finale is index 5)', () => {
    expect(stepIndex(0, 'prev')).toBe(0);
    expect(stepIndex(2, 'next')).toBe(3);
    expect(stepIndex(SCENE_COUNT - 1, 'next')).toBe(SCENE_COUNT);
    expect(stepIndex(SCENE_COUNT, 'next')).toBe(SCENE_COUNT);
    expect(stepIndex(SCENE_COUNT, 'prev')).toBe(SCENE_COUNT - 1);
  });
  it('after the last scene: the finale, or the first scene again when looping', () => {
    expect(afterScene(1, false)).toBe(2);
    expect(afterScene(SCENE_COUNT - 1, false)).toBe(SCENE_COUNT);
    expect(afterScene(SCENE_COUNT - 1, true)).toBe(0);
  });
});

describe('when the story opens by itself', () => {
  const base = { settingsLoaded: true, onboarded: false, caseCount: 0, alreadyShownThisVisit: false };
  it('a new dentist (never seen it, no cases) gets it', () => {
    expect(autoShowDecision(base)).toBe('show');
  });
  it('waits for the settings and the case list before deciding', () => {
    expect(autoShowDecision({ ...base, settingsLoaded: false })).toBe('wait');
    expect(autoShowDecision({ ...base, caseCount: null })).toBe('wait');
  });
  it('a dentist who already has cases never gets it (and we note that they are past it)', () => {
    expect(autoShowDecision({ ...base, caseCount: 1 })).toBe('markSeen');
    expect(autoShowDecision({ ...base, caseCount: 40, alreadyShownThisVisit: true })).toBe('markSeen');
  });
  it('once seen, never again; and never twice in one visit', () => {
    expect(autoShowDecision({ ...base, onboarded: true })).toBe('none');
    expect(autoShowDecision({ ...base, onboarded: true, caseCount: 5 })).toBe('none');
    expect(autoShowDecision({ ...base, alreadyShownThisVisit: true })).toBe('none');
  });
});
