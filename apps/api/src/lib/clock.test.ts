import { describe, expect, it } from 'vitest';
import { retryClock } from './clock.js';

describe('retryClock: the time a flow that may start again decides at', () => {
  it('a live clock is read again on every attempt', () => {
    let t = 1000;
    const clock = retryClock(() => t);
    expect(clock.next()).toBe(1000);
    t = 1500;
    expect(clock.next()).toBe(1500);
  });

  it('an attempt is always LATER than the one before it, even when the clock has not moved or is a fixed time', () => {
    const frozen = retryClock(() => 1000);
    expect([frozen.next(), frozen.next(), frozen.next()]).toEqual([1000, 1001, 1002]);
    const fixed = retryClock(5000);
    expect([fixed.next(), fixed.next()]).toEqual([5000, 5001]);
  });

  it('never goes backwards when the clock does (a clock a little behind another server\'s)', () => {
    let t = 2000;
    const clock = retryClock(() => t);
    expect(clock.next()).toBe(2000);
    t = 1990;
    expect(clock.next()).toBe(2001);
  });

  it('atLeast: a renewal started by this request begins at a moment the following attempts never go before', () => {
    const clock = retryClock(() => 1000);
    expect(clock.next()).toBe(1000);
    clock.atLeast(1050);
    expect(clock.next()).toBe(1050);
    expect(clock.next()).toBe(1051);
    clock.atLeast(900); // a lower floor changes nothing
    expect(clock.next()).toBe(1052);
  });
});
