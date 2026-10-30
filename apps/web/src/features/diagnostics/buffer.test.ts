import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ kv: new Map<string, unknown>() }));
const settings = vi.hoisted(() => ({ issueReports: true }));

vi.mock('@/storage/db', () => ({
  kvGet: async (k: string, d: unknown) => (device.kv.has(k) ? device.kv.get(k) : d),
  kvSet: async (k: string, v: unknown) => void device.kv.set(k, v),
}));

vi.mock('@/app/stores', () => ({
  useSettings: { getState: () => ({ issueReports: settings.issueReports }) },
}));

import {
  clearBuffer,
  currentSessionId,
  currentTraceId,
  flushSessionToReport,
  loadBuffer,
  recordEvent,
  resetBufferForTests,
  resetDiagnosticsForTests,
  startTrace,
} from './buffer';

describe('diagnostics buffer', () => {
  beforeEach(async () => {
    device.kv.clear();
    settings.issueReports = true;
    resetDiagnosticsForTests();
    await clearBuffer();
  });

  it('records events with increasing seq and the current session id', async () => {
    const a = recordEvent({ name: 'auth.refresh', status: 'ok' });
    const b = recordEvent({ name: 'sync.start', status: 'start' });
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(b!.seq).toBeGreaterThan(a!.seq);
    expect(a!.traceId).toBeUndefined();
    await expect(flushSessionToReport()).resolves.toMatchObject({ sessionId: currentSessionId(), journey: [a, b] });
  });

  it('records trace ids and server trace ids', () => {
    startTrace();
    const a = recordEvent({ name: 'drive.pass', status: 'start' });
    expect(a?.traceId).toBe(currentTraceId());
    const b = recordEvent({ name: 'api.request', status: 'ok', serverTraceId: 'srv-123' });
    expect(b?.serverTraceId).toBe('srv-123');
  });

  it('orders events by seq and keeps the most recent when over the limit', async () => {
    for (let i = 0; i < 45; i++) recordEvent({ name: `event.${i}` });
    const stored = (await loadBuffer()).map((e) => e.seq);
    expect(stored).toHaveLength(40);
    expect(stored[0]).toBe(6);
    expect(stored[39]).toBe(45);
  });

  it('does not record when the privacy switch is off', async () => {
    settings.issueReports = false;
    const a = recordEvent({ name: 'should.not.record' });
    expect(a).toBeNull();
    await expect(flushSessionToReport()).resolves.toEqual({});
  });

  it('survives a simulated reload by reading from storage', async () => {
    recordEvent({ name: 'before.reload' });
    // Simulate module reload: memory reset but storage kept.
    resetBufferForTests();
    const reloaded = await loadBuffer();
    expect(reloaded.length).toBeGreaterThan(0);
    expect(reloaded[0]?.name).toBe('before.reload');
  });

  it('clears the buffer', async () => {
    recordEvent({ name: 'to.clear' });
    await clearBuffer();
    const events = await loadBuffer();
    expect(events).toHaveLength(0);
    expect(device.kv.get('diagnostics.buffer')).toEqual([]);
  });
});
