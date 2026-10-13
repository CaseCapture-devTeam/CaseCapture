import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const store = new Map<string, { key: string; value: unknown }>();
  return {
    store,
    call: vi.fn(),
    put: vi.fn(async (row: { key: string; value: unknown }) => void store.set(row.key, row)),
    get: vi.fn(async (key: string) => store.get(key)),
  };
});
vi.mock('@/features/auth/api', () => ({ authedCall: mocks.call }));
vi.mock('@/storage/db', () => ({ db: { kv: { put: mocks.put, get: mocks.get }, transaction: async (_mode: string, _table: unknown, fn: () => unknown) => fn() } }));

import { BEAT_DEVICE_KEY, BEAT_GAP_MS, BEAT_SEEN_KEY, OWN_BEAT_ECHO_MS, beatSeen, lookAtDriveNow, onLiveDrive, onPulseDrive, ownDeviceId, resetBeat, setDriveLook, tellDriveChanged } from './beat';

const CODE_A = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
const CODE_B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const lastBody = () => mocks.call.mock.calls.at(-1)?.[2] as Record<string, unknown> | undefined;

const sentBeats = () => mocks.call.mock.calls.length;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  resetBeat();
  mocks.call.mockReset();
  mocks.put.mockClear();
  mocks.store.clear();
  let at = 1_000;
  mocks.call.mockImplementation(async () => ({ at: ++at }));
});
afterEach(() => {
  resetBeat();
  vi.useRealTimers();
});

describe('sending the beat', () => {
  it('sends one POST to the beat route with only this device\'s id, and remembers the time the server answered as seen (its own beat)', async () => {
    tellDriveChanged();
    await advance(0);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    // In general ("something changed"): no cases, so the others look at everything. Only the random id of this device rides along.
    expect(mocks.call.mock.calls[0]).toEqual(['POST', '/me/drive-beat', { from: expect.stringMatching(/^[A-Za-z0-9]{12}$/) }]);
    expect(beatSeen()).toBe('1001');
    expect(mocks.put).toHaveBeenCalledWith({ key: BEAT_SEEN_KEY, value: '1001' });
  });

  it('a burst is one beat at the start, then one trailing beat once the gap has passed (at most one every 2 seconds)', async () => {
    tellDriveChanged();
    await advance(0);
    expect(sentBeats()).toBe(1);
    for (let i = 0; i < 8; i++) {
      tellDriveChanged();
      await advance(200);
    }
    expect(sentBeats()).toBe(1); // 1.6 seconds in: still only the first (the gap is 2 s)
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

describe('the notice names the cases', () => {
  it('one case: its code and the time of the version, and this device\'s id', async () => {
    tellDriveChanged({ case: { code: CODE_A, at: 1234 } });
    await advance(0);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(lastBody()).toEqual({ cases: [{ code: CODE_A, at: 1234 }], from: expect.stringMatching(/^[A-Za-z0-9]{12}$/) });
  });

  it('several cases that change within the gap are ONE notice after it, each with its newest time; the library flag rides along', async () => {
    tellDriveChanged({ case: { code: CODE_A, at: 100 } });
    await advance(0);
    expect(sentBeats()).toBe(1);
    // ...while the gap runs: three more, one case twice.
    tellDriveChanged({ case: { code: CODE_B, at: 200 } });
    tellDriveChanged({ case: { code: CODE_A, at: 300 } });
    tellDriveChanged({ case: { code: CODE_A, at: 250 } }); // older than what is waiting: the newest time wins
    tellDriveChanged({ library: true });
    expect(sentBeats()).toBe(1);
    await advance(BEAT_GAP_MS);
    expect(sentBeats()).toBe(2);
    expect(lastBody()).toMatchObject({ cases: [{ code: CODE_B, at: 200 }, { code: CODE_A, at: 300 }], library: true });
    // What went out is not sent again.
    await advance(5 * BEAT_GAP_MS);
    expect(sentBeats()).toBe(2);
  });

  it('a general "something changed" in the mix takes the names away: the others look at everything (but the library flag and the id stay)', async () => {
    tellDriveChanged({ case: { code: CODE_A, at: 100 } });
    tellDriveChanged(); // e.g. a deletion note was sent
    tellDriveChanged({ library: true });
    await advance(0);
    expect(lastBody()).toEqual({ library: true, from: expect.any(String) });
  });

  it('a code the server would refuse (not an anonymous code) becomes a general notice instead of a refused request', async () => {
    tellDriveChanged({ case: { code: 'case-1', at: 5 } });
    await advance(0);
    expect(lastBody()).toEqual({ from: expect.any(String) });
  });

  it('more than 20 cases cannot be named: a general notice', async () => {
    for (let i = 0; i < 21; i++) tellDriveChanged({ case: { code: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, at: i } });
    await advance(0);
    expect(lastBody()).toEqual({ from: expect.any(String) });
    // exactly 20 can
    for (let i = 0; i < 20; i++) tellDriveChanged({ case: { code: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, at: i } });
    await advance(BEAT_GAP_MS);
    expect((lastBody()!.cases as unknown[]).length).toBe(20);
  });

  it('nothing but codes, times, the library flag and the device id ever goes out', async () => {
    tellDriveChanged({ case: { code: CODE_A, at: 5 } });
    tellDriveChanged({ library: true });
    await advance(0);
    for (const call of mocks.call.mock.calls) {
      const body = call[2] as Record<string, unknown>;
      expect(Object.keys(body).every((k) => ['cases', 'library', 'from'].includes(k))).toBe(true);
      for (const c of (body.cases ?? []) as Record<string, unknown>[]) expect(Object.keys(c).sort()).toEqual(['at', 'code']);
    }
  });

  it('the device id is made once, kept on the device, and the same one is used after a restart of the app', async () => {
    tellDriveChanged();
    await advance(0);
    const first = (lastBody() as { from: string }).from;
    expect(mocks.store.get(BEAT_DEVICE_KEY)?.value).toBe(first);
    resetBeat(); // the app restarted: nothing in memory, the stored id is read
    tellDriveChanged();
    await advance(0);
    expect((lastBody() as { from: string }).from).toBe(first);
    expect(ownDeviceId()).toBe(first);
  });

  it('where the device cannot keep an id, the notice still goes (without it)', async () => {
    mocks.get.mockRejectedValue(new Error('no storage'));
    try {
      tellDriveChanged({ case: { code: CODE_A, at: 5 } });
      await advance(0);
      expect(lastBody()).toEqual({ cases: [{ code: CODE_A, at: 5 }] });
    } finally {
      mocks.get.mockImplementation(async (key: string) => mocks.store.get(key));
    }
  });
});

describe('receiving the live notice', () => {
  const ME = 'meMeMeMeMe12';
  async function asDevice() {
    mocks.store.set(BEAT_DEVICE_KEY, { key: BEAT_DEVICE_KEY, value: ME });
    const look = vi.fn(() => true);
    setDriveLook(look);
    await advance(0); // (the id is read)
    return look;
  }

  it('asks for a look; a notice that names cases asks for just those', async () => {
    const look = await asDevice();
    expect(onLiveDrive({ from: 'otherDevice1' })).toBe(true);
    expect(look).toHaveBeenLastCalledWith(undefined);
    expect(onLiveDrive({ cases: [{ code: CODE_A, at: 5 }, { code: CODE_B, at: 6 }], library: true, from: 'otherDevice1' })).toBe(true);
    expect(look).toHaveBeenLastCalledWith({ targets: { cases: [{ code: CODE_A, at: 5 }, { code: CODE_B, at: 6 }], library: true } });
    // Without the library flag it is false.
    onLiveDrive({ cases: [{ code: CODE_A, at: 5 }], from: 'otherDevice1' });
    expect(look).toHaveBeenLastCalledWith({ targets: { cases: [{ code: CODE_A, at: 5 }], library: false } });
  });

  it('a case list with anything wrong in it is not trusted: the look is the full one', async () => {
    const look = await asDevice();
    onLiveDrive({ cases: [{ code: CODE_A, at: 5 }, { code: 'not-a-code', at: 6 }], from: 'otherDevice1' });
    expect(look).toHaveBeenLastCalledWith(undefined);
  });

  it('this device\'s own notice (same id) is ignored whenever it comes back; another device\'s is never ignored, even right after this device\'s own send', async () => {
    const look = await asDevice();
    tellDriveChanged({ case: { code: CODE_A, at: 5 } });
    await advance(0); // this device sent just now
    expect(onLiveDrive({ cases: [{ code: CODE_A, at: 5 }], from: ME })).toBe(false); // its own echo
    expect(look).not.toHaveBeenCalled();
    // ...the same second, another device saved a different case: not ignored (the old 5 s rule would have dropped it).
    expect(onLiveDrive({ cases: [{ code: CODE_B, at: 9 }], from: 'otherDevice1' })).toBe(true);
    expect(look).toHaveBeenCalledTimes(1);
    // The own echo is recognised long after the 5 seconds too.
    await advance(60_000);
    expect(onLiveDrive({ from: ME })).toBe(false);
  });

  it('a notice without a device id (an older app) keeps the 5 second rule', async () => {
    const look = await asDevice();
    tellDriveChanged();
    await advance(0);
    expect(onLiveDrive()).toBe(false);
    await advance(OWN_BEAT_ECHO_MS + 100);
    expect(onLiveDrive()).toBe(true);
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('the pulse that follows a look the live line already started does not look again', async () => {
    const look = await asDevice();
    onPulseDrive('100', true);
    expect(onLiveDrive({ from: 'otherDevice1', cases: [{ code: CODE_A, at: 5 }] })).toBe(true);
    onPulseDrive('200', false);
    expect(look).toHaveBeenCalledTimes(1);
  });
});
