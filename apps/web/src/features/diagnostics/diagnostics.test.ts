import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));

vi.mock('@/storage/db', () => ({
  kvGet: async (k: string, d: unknown) => (device.kv.has(k) ? device.kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void device.kv.set(k, v),
}));

import { clearBuffer, currentTraceId, flushSessionToReport, loadBuffer, resetDiagnosticsForTests } from './buffer';
import { traceOp } from './criticalOps';
import { setReportsEnabled } from './session';

describe('traceOp', () => {
  beforeEach(async () => {
    device.kv.clear();
    setReportsEnabled(true);
    resetDiagnosticsForTests();
    await clearBuffer();
  });

  it('records start and ok events under one trace id', async () => {
    const result = await traceOp('sync.send', async () => 'done');
    expect(result).toBe('done');
    const events = await loadBuffer();
    expect(events).toHaveLength(2);
    expect(events[0]?.name).toBe('sync.send.start');
    expect(events[1]?.name).toBe('sync.send');
    expect(events[1]?.status).toBe('ok');
    expect(events[1]?.traceId).toBe(events[0]?.traceId);
    expect(events[1]?.traceId).toBeTruthy();
  });

  it('records an error event and restores the previous trace id', async () => {
    const err = new Error('boom');
    await expect(traceOp('export.generate', async () => { throw err; })).rejects.toThrow('boom');
    const events = await loadBuffer();
    expect(events.some((e) => e.name === 'export.generate' && e.status === 'error')).toBe(true);
    expect(currentTraceId()).toBeNull();
  });

  it('restores the outer trace id after a nested operation', async () => {
    await traceOp('drive.pass', async () => traceOp('drive.list', async () => 'inner'));
    const events = await loadBuffer();
    const outer = events.find((e) => e.name === 'drive.pass');
    const inner = events.find((e) => e.name === 'drive.list');
    expect(outer).toBeTruthy();
    expect(inner).toBeTruthy();
    expect(outer?.traceId).not.toBe(inner?.traceId);
    expect(currentTraceId()).toBeNull();
  });

  it('does not record events when the privacy switch is off', async () => {
    setReportsEnabled(false);
    await traceOp('sync.send', async () => 'x');
    await expect(flushSessionToReport()).resolves.toEqual({});
  });

  it('marks offline errors separately', async () => {
    await expect(traceOp('drive.pass', async () => { throw { code: 'offline' }; })).rejects.toEqual({ code: 'offline' });
    const events = await loadBuffer();
    const end = events.find((e) => e.name === 'drive.pass');
    expect(end?.status).toBe('offline');
    expect(end?.detail).toBe('offline');
  });
});
