import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { CaseCaptureDB } from '@/storage/db';
import { isDeviceOnlyKey } from '@/storage/backup';
import { SLOW_KEYS_MS, SLOW_PICTURE_MS, SLOW_RECORD_MS, SLOW_WRITE_MS, STORAGE_STEPS, STORAGE_TEST_KEY, lastStorageTest, runStorageTest, verdictOf, type StorageStep, type StorageStepResult } from './storageTest';

const step = (s: StorageStep, items: number, ms: number, failed?: 'error' | 'timeout'): StorageStepResult => ({ step: s, items, ms, perItemMs: items ? ms / items : 0, ...(failed ? { failed } : {}) });
/** A device where every step answers in `fast` ms per item, except the ones overridden. */
const device = (over: Partial<Record<StorageStep, StorageStepResult>> = {}): StorageStepResult[] =>
  STORAGE_STEPS.map((s) => over[s] ?? step(s, s === 'caseKeys' || s === 'settingWrite' ? 1 : 10, s === 'caseKeys' ? 5 : s === 'settingWrite' ? 8 : 20));

describe('the verdict, chosen by rules from the numbers', () => {
  it('fast: nothing is slow', () => {
    expect(verdictOf(device())).toBe('fast');
  });

  it('the pictures\' files answer slowly while the small things are fine: the tablet that took a minute', () => {
    expect(verdictOf(device({ pictureReads: step('pictureReads', 10, 10 * (SLOW_PICTURE_MS + 1)) }))).toBe('picturesSlow');
    expect(verdictOf(device({ photoRows: step('photoRows', 10, 10 * (SLOW_PICTURE_MS + 1)) }))).toBe('picturesSlow');
    expect(verdictOf(device({ tinyReads: step('tinyReads', 10, 10 * (SLOW_PICTURE_MS + 1)) }))).toBe('picturesSlow');
  });

  it('everything slow: the storage itself', () => {
    expect(
      verdictOf(device({ pictureReads: step('pictureReads', 10, 50_000), caseRecords: step('caseRecords', 10, 10 * (SLOW_RECORD_MS + 1)) })),
    ).toBe('allSlow');
    expect(verdictOf(device({ pictureReads: step('pictureReads', 10, 50_000), caseKeys: step('caseKeys', 1, SLOW_KEYS_MS + 1) }))).toBe('allSlow');
    expect(verdictOf(device({ pictureReads: step('pictureReads', 10, 50_000), settingWrite: step('settingWrite', 1, SLOW_WRITE_MS + 1) }))).toBe('allSlow');
  });

  it('only the small things slow', () => {
    expect(verdictOf(device({ caseRecords: step('caseRecords', 10, 10 * (SLOW_RECORD_MS + 1)) }))).toBe('smallSlow');
  });

  it('a picture file that fails or does not answer is its own verdict', () => {
    expect(verdictOf(device({ pictureReads: step('pictureReads', 3, 15_000, 'timeout') }))).toBe('picturesStuck');
    expect(verdictOf(device({ pictureReads: step('pictureReads', 0, 4, 'error') }))).toBe('picturesStuck');
  });

  it('an empty device (nothing to try) with a quick write is "empty"; every step failing is "failed"', () => {
    expect(verdictOf(device({ caseKeys: step('caseKeys', 0, 2), caseRecords: step('caseRecords', 0, 1), photoRows: step('photoRows', 0, 1), pictureReads: step('pictureReads', 0, 0), tinyReads: step('tinyReads', 0, 1) }))).toBe('empty');
    expect(verdictOf(STORAGE_STEPS.map((s) => step(s, 0, 15_000, 'timeout')))).toBe('failed');
  });

  it('exactly at a limit is slow, just under is not', () => {
    expect(verdictOf(device({ pictureReads: step('pictureReads', 10, 10 * SLOW_PICTURE_MS) }))).toBe('picturesSlow');
    expect(verdictOf(device({ pictureReads: step('pictureReads', 10, 10 * SLOW_PICTURE_MS - 10) }))).toBe('fast');
  });
});

describe('running the test on a real database', () => {
  let name = '';
  let db: CaseCaptureDB;
  beforeEach(async () => {
    name = `storage-test-${Date.now()}-${Math.random()}`;
    db = new CaseCaptureDB(name);
    await db.open();
  });
  afterEach(async () => {
    db.close();
    await Dexie.delete(name);
  });

  const aCase = (id: string): CaseRecord => ({ id, specialty: 'endo', status: 'draft', tags: [], createdAt: 1, updatedAt: 1, deletedAt: null, syncId: `s-${id}`, countedAt: null, exportedAt: null }) as unknown as CaseRecord;
  const aPhoto = (n: number, blob: unknown): PhotoRecord => ({ id: `p${n}`, caseId: 'c0', name: 'x', category: 'extraoral', order: n, cover: false, w: 1, h: 1, blob, thumb: blob, mime: 'image/jpeg', createdAt: n, updatedAt: n }) as unknown as PhotoRecord;

  it('times the six steps in order, tells the progress, keeps the last result on this device only, and changes nothing else', async () => {
    await db.cases.bulkPut(Array.from({ length: 12 }, (_, i) => aCase(`c${i}`)));
    await db.photos.bulkPut(Array.from({ length: 12 }, (_, i) => aPhoto(i, { size: 20, type: 'image/jpeg' })));
    await db.photoTiny.bulkPut(Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, bytes: new ArrayBuffer(4) }) as never));
    const told: string[] = [];
    let t = 0;
    const result = await runStorageTest({ db, perf: () => (t += 10), now: () => 123_456, readByte: async () => 1, onStep: (s, i) => void told.push(`${i}:${s}`) });
    expect(told).toEqual(['1:caseKeys', '2:caseRecords', '3:photoRows', '4:pictureReads', '5:tinyReads', '6:settingWrite']);
    expect(result.steps.map((s) => [s.step, s.items])).toEqual([
      ['caseKeys', 12],
      ['caseRecords', 10],
      ['photoRows', 10],
      ['pictureReads', 10],
      ['tinyReads', 10],
      ['settingWrite', 1],
    ]);
    // (the fake clock moves 10 ms per reading, so every step took 10 ms)
    expect(result.steps.every((s) => s.ms === 10 && !s.failed)).toBe(true);
    expect(result.steps[3]!.perItemMs).toBe(1);
    expect(result.verdict).toBe('fast');
    expect(result.at).toBe(123_456);

    // Kept on this device, under a key that never goes into a backup, Drive or the library.
    expect(isDeviceOnlyKey(STORAGE_TEST_KEY)).toBe(true);
    expect(await lastStorageTest(db)).toEqual(result);
    // The cases and pictures are as they were.
    expect(await db.cases.count()).toBe(12);
    expect(await db.photos.count()).toBe(12);
  });

  it('an empty device is told as such; a picture file that cannot be read is its own verdict; a result that was never kept is null', async () => {
    expect(await lastStorageTest(db)).toBeNull();
    const empty = await runStorageTest({ db });
    expect(empty.verdict).toBe('empty');
    expect(empty.steps.find((s) => s.step === 'pictureReads')!.items).toBe(0);

    await db.photos.put(aPhoto(1, { size: 5, type: 'image/jpeg' }));
    const stuck = await runStorageTest({ db, timeoutMs: 200, readByte: () => Promise.reject(new Error('stuck')) });
    expect(stuck.steps.find((s) => s.step === 'pictureReads')!.failed).toBe('error');
    expect(stuck.verdict).toBe('picturesStuck');
  });

  it('a step that never answers is given up after the time limit, and the others still run', async () => {
    await db.photos.put(aPhoto(1, { size: 5, type: 'image/jpeg' }));
    const r = await runStorageTest({ db, timeoutMs: 60, readByte: () => new Promise<number>(() => undefined) });
    expect(r.steps.find((s) => s.step === 'pictureReads')!.failed).toBe('timeout');
    expect(r.steps.find((s) => s.step === 'settingWrite')!.items).toBe(1);
    expect(r.verdict).toBe('picturesStuck');
  });
});
