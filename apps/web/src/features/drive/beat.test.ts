import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ call: vi.fn(), put: vi.fn(async () => undefined) }));
vi.mock('@/features/auth/api', () => ({ authedCall: mocks.call }));
vi.mock('@/storage/db', () => ({ db: { kv: { put: mocks.put } } }));

import { BEAT_GAP_MS, BEAT_SEEN_KEY, beatSeen, lookAtDriveNow, onPulseDrive, resetBeat, setDriveLook, tellDriveChanged } from './beat';

const sentBeats = () => mocks.call.mock.calls.length;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  resetBeat();
  mocks.call.mockReset();
  mocks.put.mockClear();
  let at = 1_000;
  mocks.call.mockImplementation(async () => ({ at: ++at }));
});
afterEach(() => {
  resetBeat();
  vi.useRealTimers();
});

describe('sending the beat', () => {
  it('sends one empty POST to the beat route, and remembers the time the server answered as seen (its own beat)', async () => {
    tellDriveChanged();
    await advance(0);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(mocks.call.mock.calls[0]).toEqual(['POST', '/me/drive-beat']); // no body, no query
    expect(beatSeen()).toBe('1001');
    expect(mocks.put).toHaveBeenCalledWith({ key: BEAT_SEEN_KEY, value: '1001' });
  });

  it('a burst is one beat at the start, then one trailing beat once the gap has passed (at most one every ~10 seconds)', async () => {
    tellDriveChanged();
    await advance(0);
    expect(sentBeats()).toBe(1);
    for (let i = 0; i < 20; i++) {
      tellDriveChanged();
      await advance(200);
    }
    expect(sentBeats()).toBe(1); // 4 seconds in: still only the first
    await advance(BEAT_GAP_MS);
    expect(sentBeats()).toBe(2); // the trailing one
    await advance(5 * BEAT_GAP_MS);
    expect(sentBeats()).toBe(2); // and nothing more by itself
    tellDriveChanged();
    await advance(0);
    expect(sentBeats()).toBe(3); // a calm period later it goes at once
  });

  it("another device's beat that came just before this one, and that this device never saw, still makes it look (the pulse will only show its own time)", async () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive('500', true); // what this device knows: the last beat was at 500
    mocks.call.mockResolvedValueOnce({ at: 900, prev: 700 }); // the server had 700 stored: another device's, never seen here
    tellDriveChanged();
    await advance(0);
    expect(look).toHaveBeenCalledTimes(1);
    expect(beatSeen()).toBe('900');
    onPulseDrive('900', false); // its own beat in the pulse: no second look
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('a beat that follows one this device already knows (its own last one, or one the pulse showed) does not look', async () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive('500', true);
    mocks.call.mockResolvedValueOnce({ at: 900, prev: 500 }).mockResolvedValueOnce({ at: 1900, prev: 900 }).mockResolvedValueOnce({ at: 2900 });
    for (let i = 0; i < 3; i++) {
      tellDriveChanged();
      await advance(BEAT_GAP_MS);
    }
    expect(sentBeats()).toBe(3);
    expect(look).not.toHaveBeenCalled(); // (the last answer is an older server's, without `prev`: nothing to compare)
  });

  it('a failed beat is dropped: it never throws, and it is not retried by itself', async () => {
    mocks.call.mockRejectedValue(new Error('network'));
    expect(() => tellDriveChanged()).not.toThrow();
    await advance(0);
    await advance(10 * BEAT_GAP_MS);
    expect(sentBeats()).toBe(1);
    expect(beatSeen()).toBeNull();
  });

  it('a strange answer is ignored', async () => {
    mocks.call.mockResolvedValue({ nope: 1 });
    tellDriveChanged();
    await advance(0);
    expect(beatSeen()).toBeNull();
  });

  it('offline: dropped, nothing is sent', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    tellDriveChanged();
    await advance(5 * BEAT_GAP_MS);
    expect(sentBeats()).toBe(0);
  });

  it('a sign-out cancels a waiting beat', async () => {
    tellDriveChanged();
    await advance(0);
    tellDriveChanged();
    resetBeat();
    await advance(5 * BEAT_GAP_MS);
    expect(sentBeats()).toBe(1);
  });
});

describe('receiving the beat (the "drive" part of the pulse)', () => {
  it('the first answer of a session only records it', () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive('5000', true);
    expect(look).not.toHaveBeenCalled();
    expect(beatSeen()).toBe('5000');
  });

  it('a different time later asks for one quiet look; the same time again does not', () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive('5000', true);
    onPulseDrive('5000', false);
    expect(look).not.toHaveBeenCalled();
    onPulseDrive('6000', false);
    expect(look).toHaveBeenCalledTimes(1);
    onPulseDrive('6000', false);
    expect(look).toHaveBeenCalledTimes(1);
    onPulseDrive('7000', false);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('this device\'s own beat is ignored (the answer to its request was remembered)', async () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive('0', true);
    tellDriveChanged();
    await advance(0);
    const own = beatSeen()!;
    onPulseDrive(own, false); // the pulse that carries it
    expect(look).not.toHaveBeenCalled();
  });

  it('an older server (no part), a never-sent beat and Drive not connected do nothing', () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    onPulseDrive(undefined, true);
    onPulseDrive(undefined, false);
    onPulseDrive('0', false);
    expect(look).not.toHaveBeenCalled();
    setDriveLook(null);
    expect(() => onPulseDrive('9', false)).not.toThrow();
    expect(lookAtDriveNow()).toBe(false);
  });

  it('a look that throws never breaks the pulse', () => {
    setDriveLook(() => {
      throw new Error('x');
    });
    onPulseDrive('1', true);
    expect(() => onPulseDrive('2', false)).not.toThrow();
  });

  it('passes the "only if older than" option through', () => {
    const look = vi.fn(() => true);
    setDriveLook(look);
    lookAtDriveNow({ ifOlderThanMs: 20_000 });
    expect(look).toHaveBeenCalledWith({ ifOlderThanMs: 20_000 });
  });
});
