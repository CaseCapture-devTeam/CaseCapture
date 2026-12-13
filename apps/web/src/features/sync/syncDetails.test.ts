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

describe('where the time went (the tablet that took four minutes for a first pass)', () => {
  const tablet: PassReport = {
    id: 1,
    startedAt: NOW - 257_000,
    why: 'start',
    manual: false,
    quiet: false,
    outcome: 'running',
    errorKind: null,
    lockWaitMs: 0,
    totalMs: 257_000,
    stages: [
      { stage: 'token', ms: 60_000, ok: true, requests: 1, slowest: { kind: 'token', ms: 58_000, status: 200 }, split: { internet: 58_000, beforeSent: 55_000, connecting: 40_000, worker: 3_000, storage: 1_100, storageKinds: { health: 900, writing: 200 }, slowestStorage: { kind: 'health', ms: 900 }, waiting: 1_000, paused: 0, refreshLock: 0 } },
      { stage: 'folder', ms: 60_000, ok: true, requests: 1, slowest: null, split: { internet: 3_200, beforeSent: null, connecting: null, worker: null, storage: 1_100, storageKinds: { cases: 1_100 }, slowestStorage: null, waiting: 56_000, paused: 55_000, refreshLock: 0 } },
      { stage: 'restore', ms: 900, ok: true, requests: 3, slowest: null, restored: 2 },
    ],
    requests: 5,
    slowest: { kind: 'token', ms: 58_000, status: 200 },
    restored: 2,
    casesSent: 0,
    photosSent: 0,
    appAgeMs: 74_000,
    timerLateMs: 68_500,
    startNotes: { signedInAt: 3_100, engineAt: 3_600, hiddenBeforeMs: 0 },
    pauses: { count: 4, totalMs: 192_000, longestMs: 58_000 },
    hiddenMs: 0,
    storageProbeMs: 1_240,
    storageProbeBusy: ['health'],
    swInstallMs: 41_000,
    swInstallState: 'installed',
  };
  const device = {
    browser: 'Chrome 141 on Android 12',
    installed: true,
    storage: { usedBytes: 12 * 1024 * 1024, quotaBytes: 4.2 * 1024 * 1024 * 1024, persistent: false },
    cases: 12,
    photos: 143,
    pictures: { state: 'ok', lastCheckAt: NOW - 180_000, healed: 1 },
    sw: { supported: true, controlled: true, installing: false, waiting: true },
  };
  const text = syncDetailsText({ ...input, passes: [tablet], device });

  it('tells each long step with its internet, storage and waiting time, what the storage was busy with, and what the page being paused explains', () => {
    expect(text).toContain("token 1 min (internet 58 s (of it 55 s before the request left, 40 s making a connection, 3.0 s waking the app's helper), this device's storage 1.1 s (busy with: health check 900 ms, writing 200 ms), waiting 1.0 s)");
    expect(text).toContain("folder 1 min (internet 3.2 s, this device's storage 1.1 s (busy with: reading cases 1.1 s), waiting 56 s, paused by the device 55 s)");
    // short steps stay plain
    expect(text).toContain('restore 900 ms, 2 cases brought in');
  });

  it('prints the slowest request of every step that took 2 s or more, and the pass notes', () => {
    expect(text).toContain('slowest request in this step: token, 58 s, status 200; 1 request');
    expect(text).toContain('storage was SLOW to answer at the start: 1.2 s (busy with: health check)');
    expect(text).toContain('paused by the device: 4 times, 3 min 12 s in all, longest 58 s; tab stayed on screen');
    expect(text).toContain('app helper (service worker) was installing for 41 s during this pass (ended installed)');
    expect(text).toContain('its timer fired 1 min 9 s late');
  });

  it('says what kind of device this is, in safe words, and why the first pass was late', () => {
    expect(text).toContain('Browser: Chrome 141 on Android 12');
    expect(text).toContain('Opened as: installed app');
    expect(text).toContain('Device storage: 12 MB used of 4.2 GB allowed; kept safe from clearing: no');
    expect(text).toContain('On this device: 12 cases, 143 photos');
    expect(text).toContain('Picture check: ok; last check 3 min ago');
    expect(text).toContain('found stuck and cleared once since the app opened');
    expect(text).toContain('Service worker: controlling this page: yes; new version: waiting; install ran during the last pass: yes, 41 s (ended installed)');
    expect(text).toContain('Storage speed: answered in 1.2 s at the start of pass #1 (SLOW); busy with: health check');
    expect(text).toContain('First pass: began 1 min 14 s after the app opened (signed in at 3.1 s; sync started at 3.6 s; its start timer fired 1 min 9 s late; tab hidden for 0 ms before it)');
  });

  it('a step before the new numbers existed, or under 2 s, is told as before', () => {
    const old = syncDetailsText({ ...input, passes: [{ ...pass, stages: [{ stage: 'look', ms: 30_100, ok: true, requests: 1, slowest: null }] }] });
    expect(old).toContain('look 30 s');
    expect(old).not.toContain('internet');
    expect(old).not.toContain('paused by the device');
  });

  it('PRIVACY: nothing in the new text is an address, a query, a token, a key, a file name or a name', () => {
    const joined = text
      .split('\n')
      .filter((l) => !l.includes('Address:'))
      .join('\n');
    expect(joined).not.toMatch(/https?:|googleapis|\/v1\/|bearer|secret|\.json|\.jpg|\.png/i);
    expect(joined).not.toMatch(/AGS3|HMSCore|HUAWEI/);
  });
});

describe('the instant mirror in the copy', () => {
  const base = { ...input, live: { state: 'open', since: NOW - 60_000, lastMessageAt: NOW - 1_000, tries: 0, lastClose: null } };
  const stats = {
    sent: { count: 3, lastAt: NOW - 12_000 },
    received: 5,
    written: { count: 2, lastAt: NOW - 3_000, lastDelayMs: 700 },
    skipped: { cannotOpen: 1, noKey: 0, alreadyHad: 2, notHere: 0, noDrive: 0, tooBig: 0, rateCap: 0, keptForEditor: 0, needsDrive: 0, unusable: 0 },
  };

  it('counts what was sent, received and written here, and each reason a change was not written', () => {
    const t = syncDetailsText({ ...base, mirror: { state: 'on', lastArrival: null, stats } });
    expect(t).toContain('Instant mirror since the app opened: sent 3 (last 12 s ago');
    expect(t).toContain('received 5; written here 2 (last 3.0 s ago');
    expect(t).toContain('about 700 ms after it was saved)');
    expect(t).toContain("Instant mirror, not written or not sent: could not open it (this device's account key differs) 1; already had this version or a newer one 2");
  });

  it('says none when nothing was skipped', () => {
    const t = syncDetailsText({ ...base, mirror: { state: 'on', lastArrival: null, stats: { ...stats, skipped: { ...stats.skipped, cannotOpen: 0, alreadyHad: 0 } } } });
    expect(t).toContain('Instant mirror, not written or not sent: none');
  });

  it('every reason has its words', () => {
    const all = { ...stats.skipped, cannotOpen: 1, noKey: 1, alreadyHad: 1, notHere: 1, noDrive: 1, tooBig: 1, rateCap: 1, keptForEditor: 1, needsDrive: 1, unusable: 1 };
    const t = syncDetailsText({ ...base, mirror: { state: 'on', lastArrival: null, stats: { ...stats, skipped: all } } });
    for (const w of ['this device has no account key 1', 'that case is not on this device 1', 'Google Drive not connected here 1', 'too big, left to Google Drive 1', 'over the rate cap 1']) expect(t).toContain(w);
  });

  it('an out-of-date key is said as it is on the screen, and an unconfirmed one is not on', () => {
    expect(syncDetailsText({ ...base, mirror: { state: 'keyOld', lastArrival: null } })).toContain("Instant mirror: off: this device's account key is out of date. Type your password once to fix it.");
    const unknown = syncDetailsText({ ...base, mirror: { state: 'keyUnknown', lastArrival: null } });
    expect(unknown).toContain('Instant mirror: not confirmed');
    expect(unknown).not.toContain('Instant mirror: on');
  });
});

describe('the storage, by table and by test', () => {
  const slow: PassReport = {
    ...pass,
    id: 2,
    stages: [
      {
        stage: 'send',
        ms: 63_000,
        ok: true,
        requests: 2,
        slowest: null,
        casesSent: 1,
        split: {
          internet: 9_000,
          beforeSent: null,
          connecting: null,
          worker: null,
          storage: 63_000,
          storageKinds: { cases: 63_000 },
          storageTables: { cases: 1_200, photos: 58_000, kv: 3_000, photoTiny: 400 },
          slowestStorage: null,
          waiting: 0,
          paused: 0,
          refreshLock: 0,
        },
      },
    ],
  };

  it('a long step tells its storage time table by table, in words that name the table', () => {
    const text = syncDetailsText({ ...input, passes: [slow] });
    expect(text).toContain('storage by table: cases 1.2 s · photos (pictures) 58 s · kv (settings) 3.0 s · photoTiny (thumbnail copies) 400 ms');
  });

  it('names the tables behind "other", biggest first', () => {
    const withOther = { ...slow, stages: [{ ...slow.stages[0]!, split: { ...slow.stages[0]!.split!, storageTables: { cases: 1_200, other: 2_500 }, otherTables: { learned: 400, tombstones: 2_100 } } }] };
    expect(syncDetailsText({ ...input, passes: [withOther] })).toContain('of "other": tombstones 2.1 s, learned 400 ms');
  });

  it('holds the last storage test: each step and the verdict, and nothing when it was never run', () => {
    expect(syncDetailsText(input)).not.toContain('Storage test');
    const text = syncDetailsText({
      ...input,
      storageTest: {
        at: NOW - 60_000,
        pictureMs: 5_000,
        verdict: 'picturesSlow',
        steps: [
          { step: 'caseKeys', items: 36, ms: 40, perItemMs: 1.1 },
          { step: 'caseRecords', items: 10, ms: 60, perItemMs: 6 },
          { step: 'photoRows', items: 10, ms: 900, perItemMs: 90 },
          { step: 'pictureReads', items: 10, ms: 50_000, perItemMs: 5_000 },
          { step: 'tinyReads', items: 0, ms: 3, perItemMs: 0 },
          { step: 'settingWrite', items: 0, ms: 15_000, perItemMs: 0, failed: 'timeout' },
        ],
      },
    });
    expect(text).toContain('Storage test (1 min ago (2026-10-12 21:39:03 UTC))');
    expect(text).toContain('  picture file reads (1 byte): 10 in 50 s (5.0 s each)');
    expect(text).toContain('  thumbnail copies: none to try');
    expect(text).toContain('  one small write: no answer in time');
    expect(text).toContain("Verdict: the pictures' files answer slowly (about 5.0 s each); the sync avoids them");
  });
});

describe('the lines about change notes', () => {
  const stats = (over: Record<string, unknown> = {}) => ({
    made: 3,
    sent: 2,
    sentChars: 1600,
    received: 5,
    applied: 4,
    duplicates: 1,
    unknownCase: 0,
    gaps: 1,
    checked: 4,
    mismatches: 0,
    unchecked: 1,
    fallbacks: 0,
    catchUps: 2,
    segmentsRead: 3,
    fromDrive: 2,
    segmentsWritten: 1,
    skipped: { tooBig: 0, rateCap: 0, noKey: 0, failed: 0, cannotOpen: 0, unusable: 0, quarantined: 0 },
    ...over,
  });
  it('say whether they are on, what they did, and how the last changes arrived (by note or by the whole case)', () => {
    const text = syncDetailsText({
      ...input,
      notes: {
        state: 'on',
        deviceOff: false,
        stats: stats({ skipped: { tooBig: 1, rateCap: 0, noKey: 0, failed: 0, cannotOpen: 0, unusable: 0, quarantined: 0 } }),
        arrivals: [
          { at: NOW - 5_000, afterMs: 320, how: 'note' },
          { at: NOW - 60_000, afterMs: 1_400, how: 'mirror' },
          { at: NOW - 120_000, afterMs: 5_200, how: 'drive' },
        ],
        lastCatchUp: { at: NOW - 30_000, changes: 14 },
        waiting: { drive: 2, line: 0 },
      },
    });
    expect(text).toContain('Change notes: on');
    expect(text).toContain('made here 3; sent 2; received 5; written here 4; already known 1');
    expect(text).toContain('4 equal; 0 different; 1 not comparable');
    expect(text).toContain('0 to send; 2 to put in Google Drive');
    expect(text).toContain('last catch-up: 14 changes');
    expect(text).toContain('too big for one message, left to Google Drive: 1');
    expect(text).toContain('Change from another device: arrived in 320 ms by note');
    expect(text).toContain('arrived in 1.4 s by the whole case (instant mirror)');
    expect(text).toContain('arrived in 5.2 s by the whole case (Google Drive)');
  });
  it('say why they are off, and print nothing when the caller does not know them', () => {
    const off = syncDetailsText({ ...input, notes: { state: 'on', deviceOff: true, stats: stats(), arrivals: [], lastCatchUp: null, waiting: { drive: 0, line: 0 } } });
    expect(off).toContain('Change notes: off: switched off on this device');
    expect(off).toContain('Last changes from other devices: none yet');
    expect(syncDetailsText(input)).not.toContain('Change notes');
  });
});
