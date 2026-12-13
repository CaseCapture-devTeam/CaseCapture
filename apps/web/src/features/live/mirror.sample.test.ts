// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { makeCase } from '@/features/drive/fakeDrive';
import { CaseCaptureDB } from '@/storage/db';
import { MIRROR_GAP_MS, createMirror, createMirrorStore } from './mirror';
import { makeAccountKey, makeClock, makeLine } from './mirrorRig';

vi.setConfig({ testTimeout: 60000 });

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
let n = 0;
let dbs: CaseCaptureDB[] = [];
beforeEach(() => void vi.stubGlobal('crypto', webcrypto));
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

async function device(id: string, clock: ReturnType<typeof makeClock>, line: ReturnType<typeof makeLine>) {
  const db = new CaseCaptureDB(`mirror-sample-test-${++n}`);
  await db.open();
  dbs.push(db);
  const applied: unknown[] = [];
  const key = await makeAccountKey();
  const mirror = createMirror({
    getDb: () => db,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    deviceId: async () => id,
    ...key,
    sendFrame: (frame) => line.send(id, frame),
    apply: async (file) => {
      applied.push(file);
      return { result: 'applied' as const, savedAt: file.case.updatedAt };
    },
    askDrive: () => undefined,
    store: createMirrorStore(),
  });
  line.join({ id, receive: (msg) => mirror.receive(msg), idle: () => mirror.idle() });
  mirror.setLine(true, true);
  return { db, mirror, applied };
}

describe('the instant mirror and the sample case', () => {
  it('a sample never goes on the live line; the same case without the mark does', async () => {
    const clock = makeClock();
    const line = makeLine();
    const a = await device('devA0000001', clock, line);
    const b = await device('devB0000001', clock, line);
    const SAMPLE = { v: 1 as const, at: 1, story: 'ortho' };
    await a.db.cases.put(makeCase('c1', 2_000, { syncId: CODE, sample: SAMPLE }));
    await b.db.cases.put(makeCase('c1', 1_000, { syncId: CODE }));
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(line.frames).toEqual([]);
    expect(b.applied).toEqual([]);
    // the same case, once it is a real one, travels
    await a.db.cases.put(makeCase('c1', 3_000, { syncId: CODE }));
    await clock.advance(MIRROR_GAP_MS + 1);
    a.mirror.afterSave('c1');
    await clock.advance(0);
    await line.idle();
    expect(line.frames.length).toBeGreaterThan(0);
    expect(b.applied).toHaveLength(1);
  });
});
