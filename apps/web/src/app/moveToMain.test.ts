import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaseCaptureDB } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { isTestHost, LINK_PAGE_RE, MAIN_ORIGIN } from './testHosts';
import {
  leaveThisAddress,
  moveTarget,
  runMove,
  scanLocal,
  type AskOptions,
  type LocalScan,
  type MoveChoice,
  type MoveDeps,
  type MoveScreen,
  type UnsentCounts,
} from './moveToMain';

const counts = (over: Partial<UnsentCounts> = {}): UnsentCounts => ({ name: 'casecapture_u1', cases: 0, team: 0, notes: 0, usage: 0, issues: 0, ...over });
const scanOf = (...databases: UnsentCounts[]): LocalScan => ({ databases });
const GO = 'go https://casecapture.pro/cases?tab=x#frag';

/** A move with every outside part replaced; `scans` is what the device looks like at the 1st, 2nd... look. */
function harness(scans: LocalScan[], over: Partial<MoveDeps> & { choices?: MoveChoice[]; path?: string } = {}) {
  const { choices: wanted, path, ...rest } = over;
  const log: string[] = [];
  const shown: MoveScreen[] = [];
  const asked: AskOptions[] = [];
  const choices = [...(wanted ?? [])];
  let look = 0;
  const deps: MoveDeps = {
    loc: { pathname: path ?? '/cases', search: '?tab=x', hash: '#frag' },
    online: () => true,
    scan: async () => {
      log.push('scan');
      return scans[Math.min(look++, scans.length - 1)]!;
    },
    send: vi.fn(async () => {
      log.push('send');
      return true;
    }),
    backup: vi.fn(async () => {
      log.push('backup');
      return true;
    }),
    leave: vi.fn(async () => void log.push('leave')),
    go: vi.fn((url: string) => void log.push(`go ${url}`)),
    view: {
      show: (s) => void shown.push(s),
      ask: async (o) => {
        asked.push(o);
        log.push('ask');
        return choices.shift() ?? 'move';
      },
    },
    ...rest,
  };
  return { deps, log, shown, asked };
}

describe('the test addresses', () => {
  it('knows them, and only them', () => {
    for (const h of ['casecapture.pages.dev', 'abc123.casecapture.pages.dev', 'CASECAPTURE-PREVIEW.FAYOUM.WORKERS.DEV']) expect(isTestHost(h), h).toBe(true);
    for (const h of ['casecapture.pro', 'www.casecapture.pro', 'localhost', '127.0.0.1', 'pages.dev.evil.example', 'notpages.dev.example']) expect(isTestHost(h), h).toBe(false);
  });
  it('a build can name its own address main, so that address stops being a test address', async () => {
    vi.stubEnv('VITE_MOVE_TARGET', 'https://staging.casecapture.pages.dev');
    vi.resetModules();
    const t = await import('./testHosts');
    expect(t.MAIN_ORIGIN).toBe('https://staging.casecapture.pages.dev');
    expect(t.isTestHost('staging.casecapture.pages.dev')).toBe(false);
    expect(t.isTestHost('other.casecapture.pages.dev')).toBe(true);
    expect(t.isTestHost('casecapture.pro')).toBe(false);
  });
  it('knows the link pages', () => {
    for (const p of ['/s/abc', '/p/abc', '/j/abc', '/e/abc', '/dr/handle', '/s']) expect(LINK_PAGE_RE.test(p), p).toBe(true);
    for (const p of ['/', '/cases', '/settings', '/sample', '/p2/x', '/drx/y']) expect(LINK_PAGE_RE.test(p), p).toBe(false);
  });
  it('moves to the same page of the main address, keeping the part after #', () => {
    expect(moveTarget({ pathname: '/s/AbC', search: '', hash: '#theKey&l=ar' })).toBe('https://casecapture.pro/s/AbC#theKey&l=ar');
    expect(moveTarget({ pathname: '/cases', search: '?tab=a', hash: '' })).toBe(`${MAIN_ORIGIN}/cases?tab=a`);
  });
});

describe('the move: link pages', () => {
  it('moves at once, without looking at the device, keeping the key after #', async () => {
    for (const path of ['/s/abc', '/p/abc', '/j/abc', '/e/abc', '/dr/handle']) {
      const h = harness([scanOf(counts({ cases: 3 }))], { path });
      await runMove(h.deps);
      expect(h.log, path).toEqual([`go https://casecapture.pro${path}?tab=x#frag`]);
    }
  });
});

describe('the move: nothing to protect', () => {
  it('a device with no local database leaves at once (notifications and workers removed first), keeping path, query and fragment', async () => {
    const h = harness([scanOf()]);
    await runMove(h.deps);
    expect(h.log).toEqual(['scan', 'leave', GO]);
    expect(h.deps.send).not.toHaveBeenCalled();
    expect(h.shown).toEqual([]);
  });

  it('a database with everything already backed up moves without a question', async () => {
    const h = harness([scanOf(counts())]);
    await runMove(h.deps);
    expect(h.log).toEqual(['scan', 'leave', GO]);
    expect(h.asked).toEqual([]);
  });
});

describe('the move: something is not backed up', () => {
  it('sends it (60 s at most), looks again, and moves once it is all sent', async () => {
    const h = harness([scanOf(counts({ cases: 2, team: 1 })), scanOf(counts())]);
    await runMove(h.deps);
    expect(h.deps.send).toHaveBeenCalledWith(expect.objectContaining({ limitMs: 60_000, minorOnly: false }));
    expect(h.log).toEqual(['scan', 'send', 'scan', 'leave', GO]);
    expect(h.asked).toEqual([]);
    expect(h.shown[0]).toEqual({ kind: 'sending' });
    expect(h.shown[h.shown.length - 1]).toEqual({ kind: 'moving' });
  });

  it('shows the progress the send reports', async () => {
    const h = harness([scanOf(counts({ cases: 1 })), scanOf(counts())], {
      send: async (o) => {
        o.onStep({ step: 'drive', done: 3, total: 9 });
        return true;
      },
    });
    await runMove(h.deps);
    expect(h.shown).toContainEqual({ kind: 'sending', step: 'drive', done: 3, total: 9 });
  });

  it('when it cannot be sent it asks first; the backup file is made for the database that holds it; moving waits for the dentist', async () => {
    const still = scanOf(counts({ cases: 2 }), counts({ name: 'casecapture_u2' }));
    const h = harness([still], { choices: ['backup', 'move'], send: vi.fn(async () => false) });
    await runMove(h.deps);
    expect(h.deps.backup).toHaveBeenCalledWith(['casecapture_u1']);
    expect(h.asked).toEqual([
      { savedBackup: false, backupFailed: false, canRetry: true },
      { savedBackup: true, backupFailed: false, canRetry: true },
    ]);
    expect(h.log.slice(-5)).toEqual(['ask', 'backup', 'ask', 'leave', GO]);
  });

  it('never moves on its own while work is unsent: with no choice made the screen simply waits', async () => {
    const h = harness([scanOf(counts({ cases: 1 }))], {
      send: vi.fn(async () => false),
      view: { show: () => undefined, ask: () => new Promise<MoveChoice>(() => undefined) },
    });
    const done = vi.fn();
    void runMove(h.deps).then(done);
    await new Promise((r) => setTimeout(r, 20));
    expect(done).not.toHaveBeenCalled();
    expect(h.deps.go).not.toHaveBeenCalled();
    expect(h.deps.leave).not.toHaveBeenCalled();
  });

  it('a failed backup is said, and asking goes on', async () => {
    const h = harness([scanOf(counts({ cases: 1 }))], { choices: ['backup', 'move'], send: vi.fn(async () => false), backup: vi.fn(async () => false) });
    await runMove(h.deps);
    expect(h.asked[1]).toEqual({ savedBackup: false, backupFailed: true, canRetry: true });
    expect(h.deps.go).toHaveBeenCalled();
  });

  it('"Try sending again" sends again, and moves when that worked', async () => {
    const h = harness([scanOf(counts({ cases: 1 })), scanOf(counts({ cases: 1 })), scanOf(counts())], { choices: ['retry'], send: vi.fn(async () => true) });
    await runMove(h.deps);
    expect(h.deps.send).toHaveBeenCalledTimes(2);
    expect(h.asked).toHaveLength(1);
    expect(h.deps.go).toHaveBeenCalledTimes(1);
  });

  it('offline: nothing is sent, the dentist is asked at once and "try again" is not offered', async () => {
    const h = harness([scanOf(counts({ cases: 1 }))], { online: () => false, choices: ['move'] });
    await runMove(h.deps);
    expect(h.deps.send).not.toHaveBeenCalled();
    expect(h.asked).toEqual([{ savedBackup: false, backupFailed: false, canRetry: false }]);
    expect(h.deps.go).toHaveBeenCalled();
  });

  it('a database that cannot be read counts as possibly holding unsent work', async () => {
    const h = harness([scanOf(counts({ unreadable: true }))], { choices: ['move'], send: vi.fn(async () => false) });
    await runMove(h.deps);
    expect(h.asked).toHaveLength(1);
  });

  it('only small anonymous leftovers (usage numbers, problem reports): tried for 10 s, then moves even if they could not go', async () => {
    const h = harness([scanOf(counts({ usage: 4, issues: 1 }))], { send: vi.fn(async () => false) });
    await runMove(h.deps);
    expect(h.deps.send).toHaveBeenCalledWith(expect.objectContaining({ limitMs: 10_000, minorOnly: true }));
    expect(h.asked).toEqual([]);
    expect(h.deps.go).toHaveBeenCalledTimes(1);
  });

  it('the look at the device failing is treated like unsent work (never a silent move)', async () => {
    const h = harness([scanOf()], { scan: vi.fn(async () => Promise.reject(new Error('blocked'))), choices: ['move'], send: vi.fn(async () => false) });
    await runMove(h.deps);
    expect(h.asked).toHaveLength(1);
  });
});

describe('looking at the device (read only)', () => {
  const opened: CaseCaptureDB[] = [];
  const open = async (name: string) => {
    const d = new CaseCaptureDB(name);
    await d.open();
    opened.push(d);
    return d;
  };
  const aCase = (id: string, over: Record<string, unknown> = {}) => ({ id, updatedAt: 100, createdAt: 1, status: 'draft', specialty: 'ortho', ...over }) as unknown as CaseRecord;

  afterEach(() => {
    for (const d of opened.splice(0)) d.close();
  });

  it('counts what is waiting, per database, and skips the sign-in list and the placeholder', async () => {
    const d = await open('casecapture_user-a');
    await d.cases.bulkPut([aCase('c1'), aCase('c2', { driveSyncedAt: 100 }), aCase('c3', { sample: { v: 1 } })]);
    await d.teamOutbox.put({ id: 't1', teamCaseId: 'tc' });
    await d.outbox.bulkPut([
      { id: 'o1', type: 'x', at: 1, data: {}, attempts: 0 },
      { id: 'o2', type: 'x', at: 1, data: {}, attempts: 0 },
    ] as never);
    await d.kv.put({ key: 'issues.queue', value: [{ id: 'r1' }] });
    await d.noteLog.put({ first: 1, last: 1, c: 'a', at: 1, batch: [] as never, sent: 0, inDrive: 0, folded: 0 });
    await d.noteLog.put({ first: 2, last: 2, c: 'a', at: 1, batch: [] as never, sent: 0, inDrive: 0, folded: 1 });
    await open('casecapture_meta');
    const scan = await scanLocal(indexedDB);
    expect(scan.databases.map((x) => x.name)).toEqual(['casecapture_user-a']);
    expect(scan.databases[0]).toEqual({ name: 'casecapture_user-a', cases: 1, team: 1, notes: 1, usage: 2, issues: 1 });
  });

  it('does not create a database that is not there, and changes nothing it reads', async () => {
    const d = await open('casecapture_user-b');
    await d.cases.put(aCase('c1'));
    const before = (await indexedDB.databases()).map((x) => `${x.name}@${x.version}`).sort();
    await scanLocal(indexedDB);
    expect((await indexedDB.databases()).map((x) => `${x.name}@${x.version}`).sort()).toEqual(before);
    expect((await d.cases.get('c1'))?.updatedAt).toBe(100);
  });

  it('a device with no storage at all has nothing local', async () => {
    expect(await scanLocal(undefined)).toEqual({ databases: [] });
  });
});

describe('leaving the address', () => {
  const reg = (endpoint: string | null) => {
    const unsubscribe = vi.fn(async () => true);
    const unregister = vi.fn(async () => true);
    return { unsubscribe, unregister, value: { pushManager: { getSubscription: async () => (endpoint ? { endpoint, unsubscribe } : null) }, unregister } as unknown as ServiceWorkerRegistration };
  };

  it('tells the account to forget the notification address, unsubscribes it and removes the workers', async () => {
    const a = reg('https://push.example/abc');
    const b = reg(null);
    const forget = vi.fn(async () => undefined);
    await leaveThisAddress({ registrations: async () => [a.value, b.value], forget });
    expect(forget).toHaveBeenCalledWith('https://push.example/abc');
    expect(a.unsubscribe).toHaveBeenCalled();
    expect(a.unregister).toHaveBeenCalled();
    expect(b.unregister).toHaveBeenCalled();
  });

  it('still leaves when the account cannot be reached or hangs', async () => {
    const a = reg('https://push.example/abc');
    await leaveThisAddress({ registrations: async () => [a.value], forget: () => Promise.reject(new Error('offline')) });
    expect(a.unsubscribe).toHaveBeenCalled();
    expect(a.unregister).toHaveBeenCalled();
    const b = reg('https://push.example/def');
    await leaveThisAddress({ registrations: async () => [b.value], forget: () => new Promise(() => undefined), forgetLimitMs: 10 });
    expect(b.unregister).toHaveBeenCalled();
  });

  it('survives a browser without service workers', async () => {
    await expect(leaveThisAddress({ registrations: () => Promise.reject(new Error('none')), forget: async () => undefined })).resolves.toBeUndefined();
  });
});
