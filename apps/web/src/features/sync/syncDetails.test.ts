import { describe, expect, it } from 'vitest';
import type { PassReport } from '@/features/drive/passReport';
import { formatMs, syncDetailsText, type SyncDetailsInput } from './syncDetails';

const NOW = Date.UTC(2026, 9, 12, 21, 40, 3);
const pass: PassReport = {
  id: 7,
  startedAt: NOW - 90_000,
  why: 'beat',
  manual: false,
  quiet: true,
  outcome: 'timeout',
  errorKind: 'timeout_drive',
  lockWaitMs: 2_500,
  totalMs: 30_400,
  stages: [
    { stage: 'folder', ms: 300, ok: true, requests: 1, slowest: null },
    { stage: 'look', ms: 30_100, ok: false, error: 'timeout_drive', requests: 1, slowest: null },
    { stage: 'send', ms: 50, ok: true, requests: 2, slowest: null, casesSent: 1, photosSent: 4 },
  ],
  requests: 4,
  slowest: { kind: 'list', ms: 30_000, status: null, failure: 'timeout' },
  restored: 0,
  casesSent: 1,
  photosSent: 4,
};
const input: SyncDetailsInput = {
  now: NOW,
  origin: 'https://casecapture.pro',
  build: 'dca4ec8f',
  online: true,
  visible: false,
  drive: { available: true, status: 'error', email: 'dr@example.com', lastError: 'timeout', lastBackupAt: NOW - 600_000, lastLookAt: null, lastRestoreAt: NOW - 25 * 60_000, lock: 'other_tab' },
  unsentCaseIds: ['abc123def456', 'zzz999yyy888'],
  unsentPhotos: 5,
  heldCaseIds: ['hhh111iii222'],
  usagePending: 3,
  usageLastError: 'Network unavailable',
  passes: [pass],
};

describe('formatMs', () => {
  it('says milliseconds, seconds and minutes the way people read them', () => {
    expect(formatMs(640)).toBe('640 ms');
    expect(formatMs(1234)).toBe('1.2 s');
    expect(formatMs(30_400)).toBe('30 s');
    expect(formatMs(95_000)).toBe('1 min 35 s');
    expect(formatMs(120_000)).toBe('2 min');
  });
});

describe('the copied text', () => {
  const text = syncDetailsText(input);
  it('holds the device, what is waiting (by case id) and every pass with its steps', () => {
    expect(text).toContain('Address: https://casecapture.pro');
    expect(text).toContain('App version: dca4ec8f');
    expect(text).toContain('Internet: online; tab: hidden');
    expect(text).toContain('Google Drive: connected (dr@example.com); state error; last problem timeout');
    expect(text).toContain('Sync lock: held by another tab');
    expect(text).toContain('Last look at Google Drive: 25 min ago');
    expect(text).toContain('Cases not sent yet: 2 (abc123def456, zzz999yyy888)');
    expect(text).toContain('Photos not sent yet: 5');
    expect(text).toContain('Cases waiting for a good moment to update: 1 (hhh111iii222)');
    expect(text).toContain('Usage counts waiting for our server: 3 (last problem: Network unavailable)');
    expect(text).toContain('#7 2026-10-12 21:38:33 UTC - beat (quiet) -> timeout (timeout_drive) in 30 s, waited 2.5 s for the lock');
    expect(text).toContain('folder 300 ms | look 30 s, FAILED (timeout_drive) | send 50 ms, 1 case sent, 4 photos sent');
    expect(text).toContain('slowest request: list, 30 s, timeout; 4 requests');
  });
  it('says how long a change from another device took to be on screen (about, never negative) and how many requests the last send made', () => {
    const quick = syncDetailsText({ ...input, drive: { ...input.drive, lastArrival: { afterMs: 4_300, at: NOW - 30_000 }, lastSend: { requests: 1, at: NOW - 5_000 } } });
    expect(quick).toContain('Last change from another device: on screen about 4.3 s after it was saved (through Google Drive); 30 s ago');
    expect(quick).toContain('Requests in the last send: 1; 5.0 s ago');
    // (the other device's clock may be ahead: the engine never reports below zero, and the text never prints a minus sign)
    expect(syncDetailsText({ ...input, drive: { ...input.drive, lastArrival: { afterMs: -2_000, at: NOW } } })).toContain('after it was saved (through Google Drive)');
    expect(syncDetailsText({ ...input, drive: { ...input.drive, lastArrival: { afterMs: -2_000, at: NOW } } })).not.toMatch(/-\d+(\.\d+)? s after/);
    const none = syncDetailsText(input);
    expect(none).toContain('Last change from another device: none yet');
    expect(none).toContain('Requests in the last send: none yet');
  });
  it('says whether the instant mirror is on or why not, and how long its last change took to be on screen', () => {
    const base = { ...input, live: { state: 'open', since: NOW - 60_000, lastMessageAt: NOW - 1_000, tries: 0, lastClose: null } };
    const on = syncDetailsText({ ...base, mirror: { state: 'on', lastArrival: { afterMs: 700, at: NOW - 20_000 } } });
    expect(on).toContain('Instant mirror: on');
    expect(on).toContain('Last change by the instant mirror: on screen about 700 ms after it was saved (instant mirror); 20 s ago');
    const off = syncDetailsText({ ...base, mirror: { state: 'noKey', lastArrival: null } });
    expect(off).toContain('Instant mirror: off: this device has no account key');
    expect(off).toContain('Last change by the instant mirror: none yet');
    expect(syncDetailsText({ ...base, mirror: { state: 'lineClosed', lastArrival: null } })).toContain('Instant mirror: off: live line closed');
    // (a caller that does not know the mirror prints nothing about it, and never a patient name or a case id)
    expect(syncDetailsText(base)).not.toContain('Instant mirror');
  });
  it('tells the repair step of a pass by its own name', () => {
    const withRepair: PassReport = { ...pass, stages: [{ stage: 'restore', ms: 900, ok: true, requests: 3, slowest: null, restored: 1 }, { stage: 'repair', ms: 4_100, ok: true, requests: 9, slowest: null }] };
    expect(syncDetailsText({ ...input, passes: [withRepair] })).toContain('restore 900 ms, 1 case brought in | repair 4.1 s');
  });
  it('says so when there is nothing, and never has an address of Drive or a token in it', () => {
    const empty = syncDetailsText({ ...input, passes: [], unsentCaseIds: [], heldCaseIds: [], drive: { ...input.drive, available: false }, build: null });
    expect(empty).toContain('none since the app opened');
    expect(empty).toContain('App version: development');
    expect(empty).toContain('Google Drive: not available');
    expect(text).not.toContain('googleapis');
    expect(text).not.toMatch(/token/i);
  });
});
