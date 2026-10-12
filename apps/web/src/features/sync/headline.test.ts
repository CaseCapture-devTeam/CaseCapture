import { describe, expect, it } from 'vitest';
import { FRESH_LOOK_MS, headlineOf, type HeadlineInput } from './headline';

const NOW = 1_000_000_000;
/** All well: connected, idle, nothing waiting, looked a minute ago, tab visible and online. */
const well: HeadlineInput = {
  driveConnected: true,
  driveStatus: 'idle',
  driveLastError: null,
  driveUnsent: 0,
  heldCases: 0,
  lastLookAt: NOW - 60_000,
  serverPending: 0,
  serverLastError: null,
  now: NOW,
  online: true,
  visible: true,
};
const h = (over: Partial<HeadlineInput>) => headlineOf({ ...well, ...over });

describe('what the sync panel says first', () => {
  it('"All synced" only when the last pass was fine, nothing is waiting and the last look at Drive is under 10 minutes old', () => {
    expect(h({})).toEqual({ kind: 'synced' });
    expect(h({ lastLookAt: NOW - FRESH_LOOK_MS })).toEqual({ kind: 'synced' });
  });

  it('1. unsent: cases waiting to go to Google Drive', () => {
    expect(h({ driveUnsent: 3 })).toEqual({ kind: 'unsent', count: 3 });
    // ...whatever else is also wrong: it is the first line
    expect(h({ driveUnsent: 1, driveLastError: 'timeout', driveStatus: 'error', heldCases: 2, lastLookAt: null })).toEqual({ kind: 'unsent', count: 1 });
    // a paused pass (pictures that cannot be opened) still leaves cases unsent
    expect(h({ driveUnsent: 2, driveStatus: 'paused_pictures', driveLastError: 'pictures' })).toEqual({ kind: 'unsent', count: 2 });
  });

  it('2. Google Drive did not answer in time', () => {
    expect(h({ driveStatus: 'error', driveLastError: 'timeout' })).toEqual({ kind: 'drive_timeout' });
  });

  it('2. Google Drive cannot be reached although the device is online', () => {
    expect(h({ driveStatus: 'paused_offline', driveLastError: 'offline' })).toEqual({ kind: 'drive_down' });
  });

  it('2. any other Google Drive problem is the "Backup issue" it always was (even a quiet last error on an otherwise idle pass)', () => {
    for (const driveStatus of ['error', 'error_auth', 'error_full'] as const) expect(h({ driveStatus, driveLastError: 'server' }).kind).toBe('drive_problem');
    expect(h({ driveLastError: 'some_cases_failed' })).toEqual({ kind: 'drive_problem' });
  });

  it('3. our own server cannot be reached or did not answer in time', () => {
    expect(h({ driveStatus: 'paused_offline', driveLastError: 'our_server' })).toEqual({ kind: 'server' });
    expect(h({ driveStatus: 'error', driveLastError: 'our_server_timeout' })).toEqual({ kind: 'server' });
    // the usage counts could not be sent
    expect(h({ serverPending: 4, serverLastError: 'Network' })).toEqual({ kind: 'server' });
  });

  it('usage counts waiting for our server, with no error, are the old "N waiting"', () => {
    expect(h({ serverPending: 4 })).toEqual({ kind: 'waiting', count: 4 });
  });

  it('4. another tab is syncing', () => {
    expect(h({ driveLastError: 'busy_elsewhere' })).toEqual({ kind: 'other_tab' });
    // (a "Sync now" that could not get the lock ends in the error phase: still this headline, not a backup issue)
    expect(h({ driveLastError: 'busy_elsewhere', driveStatus: 'error' })).toEqual({ kind: 'other_tab' });
  });

  it('5. a newer copy waits for the open case', () => {
    expect(h({ heldCases: 2 })).toEqual({ kind: 'held', count: 2 });
  });

  it('6. the last look at Drive is old: "Last checked N min ago" (and when there has not been one: never)', () => {
    expect(h({ lastLookAt: NOW - FRESH_LOOK_MS - 1 })).toEqual({ kind: 'stale', at: NOW - FRESH_LOOK_MS - 1 });
    expect(h({ lastLookAt: NOW - 25 * 60_000 })).toEqual({ kind: 'stale', at: NOW - 25 * 60_000 });
    expect(h({ lastLookAt: null })).toEqual({ kind: 'stale', at: null });
  });

  it('an old look is no problem on a hidden tab or offline (nobody is looking, or nothing could be done)', () => {
    expect(h({ lastLookAt: NOW - 60 * 60_000, visible: false })).toEqual({ kind: 'synced' });
    expect(h({ lastLookAt: NOW - 60 * 60_000, online: false })).toEqual({ kind: 'synced' });
  });

  it('without a Google Drive connection nothing can be unsent or stale', () => {
    expect(h({ driveConnected: false, driveStatus: 'disconnected', driveUnsent: 5, lastLookAt: null })).toEqual({ kind: 'synced' });
    expect(h({ driveConnected: false, driveStatus: 'off', serverPending: 2 })).toEqual({ kind: 'waiting', count: 2 });
  });
});
