import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREFS_CHANGES_MAX, type PrefsAnswer } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';

/** A fake account on the server: one row per preference, the later change wins per key (like `apps/api/src/services/prefs.ts`). */
const server = vi.hoisted(() => ({ rows: new Map<string, { value: unknown; at: number }>(), clock: 1000, puts: [] as { key: string; value: unknown }[][] }));
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), putLogo: vi.fn(), getLogo: vi.fn(), deleteLogo: vi.fn() }));
vi.mock('./api', () => ({ prefsApi: api }));

import { prefsRunningFor, pullNow, PUSH_DEBOUNCE_MS, startPrefs, stopPrefs } from './sync';

const asAnswer = (keys?: string[]): PrefsAnswer => ({
  prefs: Object.fromEntries([...server.rows].filter(([k]) => !keys || keys.includes(k)).map(([k, v]) => [k, { value: structuredClone(v.value), at: v.at }])) as PrefsAnswer['prefs'],
  logo: null,
  library: null,
  serverTime: Date.now(),
});

let n = 0;
let device: string;
/** Open another "device": its own on-device database (the account is the same, through the fake server). */
async function switchDevice(): Promise<void> {
  stopPrefs();
  closeUserDb();
  device = `flags-${++n}`;
  await openUserDb(device);
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
}
const opened: string[] = [];
async function newDevice() {
  await switchDevice();
  opened.push(device);
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  server.rows.clear();
  server.clock = 1000;
  server.puts.length = 0;
  localStorage.clear();
  api.get.mockReset().mockImplementation(async () => asAnswer());
  api.put.mockReset().mockImplementation(async (changes: { key: string; value: unknown; agoMs?: number }[]) => {
    expect(changes.length).toBeLessThanOrEqual(PREFS_CHANGES_MAX);
    server.puts.push(changes.map((c) => ({ key: c.key, value: c.value })));
    server.clock += 100;
    for (const c of changes) {
      const at = server.clock - (c.agoMs ?? 0);
      const have = server.rows.get(c.key);
      if (!have || at > have.at) server.rows.set(c.key, { value: structuredClone(c.value), at });
    }
    return asAnswer(changes.map((c) => c.key));
  });
  api.putLogo.mockReset();
  api.getLogo.mockReset();
  api.deleteLogo.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(async () => {
  stopPrefs();
  vi.useRealTimers();
  closeUserDb();
  for (const d of opened.splice(0)) await deleteUserDb(d);
});

describe('"seen / dismissed" memories follow the dentist to the next device', () => {
  it('a card dismissed on one device is dismissed on the other after one look, and nothing un-dismisses it', async () => {
    await newDevice();
    await kvSet('engage.checklist.dismissed', true);
    await kvSet('push.card.dismissed', 1_700_000_000_000);
    await kvSet('team.guestCard.dismissed', true);
    await kvSet('howItWorks.seenStoryVersion', 6);
    await kvSet('hero.levelSeen', 'silver');
    await startPrefs(device);
    expect(server.rows.get('checklistDismissed')?.value).toBe(true);
    expect(server.rows.get('pushCardDismissedAt')?.value).toBe(1_700_000_000_000);
    expect(server.rows.get('seenStoryVersion')?.value).toBe(6);

    await newDevice();
    server.puts.length = 0;
    expect(await kvGet('engage.checklist.dismissed', false)).toBe(false);
    await startPrefs(device);
    expect(await kvGet('engage.checklist.dismissed', false)).toBe(true);
    expect(await kvGet('push.card.dismissed', 0)).toBe(1_700_000_000_000);
    expect(await kvGet('team.guestCard.dismissed', false)).toBe(true);
    expect(await kvGet('howItWorks.seenStoryVersion', 0)).toBe(6);
    expect(await kvGet('hero.levelSeen', null)).toBe('silver');
    // taking the account's values in is not a change by the dentist: nothing is sent back
    await tick();
    expect(server.puts).toHaveLength(0);

    // a later look never un-dismisses (the account still says true, the device says true)
    await pullNow();
    expect(await kvGet('engage.checklist.dismissed', false)).toBe(true);
  });

  it('the one-time card after the fifth case: shown on one device, it never shows on the next', async () => {
    await newDevice();
    await kvSet('hero.fifthExportCardAt', 1_790_000_000_000);
    await startPrefs(device);
    expect(server.rows.get('fifthExportCardAt')?.value).toBe(1_790_000_000_000);

    await newDevice();
    expect(await kvGet('hero.fifthExportCardAt', 0)).toBe(0);
    await startPrefs(device);
    expect(await kvGet('hero.fifthExportCardAt', 0)).toBe(1_790_000_000_000);
  });

  it('two devices that each know something end with the union (lists), the larger (numbers) and the higher level', async () => {
    await newDevice();
    await kvSet('howItWorks.watchedParts', [1]);
    await kvSet('hero.medalSeen', 5);
    await kvSet('hero.levelSeen', 'bronze');
    await kvSet('billing.notified', ['n1', 'n2']);
    await kvSet('hero.giftsSeen', { ids: ['g1'], at: 100 });
    await kvSet('drive.offer', { dismissals: 1, lastDismissedAt: 50, welcomeAt: 40, mirrorAt: null });
    await startPrefs(device);

    await newDevice();
    await kvSet('howItWorks.watchedParts', [2, 3]);
    await kvSet('hero.medalSeen', 10);
    await kvSet('hero.levelSeen', 'gold');
    await kvSet('billing.notified', ['n2', 'n3']);
    await kvSet('hero.giftsSeen', { ids: ['g2'], at: 200 });
    await kvSet('drive.offer', { dismissals: 3, lastDismissedAt: 30, welcomeAt: null, mirrorAt: 70 });
    await startPrefs(device);
    expect(await kvGet('howItWorks.watchedParts', [])).toEqual([1, 2, 3]);
    expect(await kvGet('hero.medalSeen', 0)).toBe(10);
    expect(await kvGet('hero.levelSeen', null)).toBe('gold');
    expect([...(await kvGet<string[]>('billing.notified', []))].sort()).toEqual(['n1', 'n2', 'n3']);
    expect(await kvGet('hero.giftsSeen', null)).toEqual({ ids: ['g2', 'g1'], at: 200 });
    expect(await kvGet('drive.offer', null)).toEqual({ dismissals: 3, lastDismissedAt: 50, welcomeAt: 40, mirrorAt: 70 });
    // and the second device told the account about the merge
    await vi.waitFor(() => expect(server.rows.get('watchedParts')?.value).toEqual([1, 2, 3]), { timeout: 8000 });
    expect(server.rows.get('levelSeen')?.value).toBe('gold');

    // the first device, back again, catches up
    await newDevice();
    await kvSet('howItWorks.watchedParts', [1]);
    await startPrefs(device);
    expect(await kvGet('howItWorks.watchedParts', [])).toEqual([1, 2, 3]);
    expect(await kvGet('hero.medalSeen', 0)).toBe(10);
  });

  it('a value an older device pushed later still cannot lower the account\'s: the merge keeps the higher one', async () => {
    server.rows.set('medalSeen', { value: 25, at: 9000 });
    await newDevice();
    await kvSet('hero.medalSeen', 5);
    await startPrefs(device);
    expect(await kvGet('hero.medalSeen', 0)).toBe(25);
    await tick();
    expect(server.rows.get('medalSeen')?.value).toBe(25);
    expect(server.puts).toHaveLength(0);
  });

  it('a screen writing a memory (kvSet) is sent about 1.5 seconds later; the engine\'s own writes are not', async () => {
    await newDevice();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(device);
    expect(api.put).not.toHaveBeenCalled();
    await kvSet('hero.medalSeen', 7);
    await vi.advanceTimersByTimeAsync(100);
    await kvSet('engage.summary.seen', ['2026-09']);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 200);
    await vi.waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
    expect(server.puts[0]!.map((c) => c.key).sort()).toEqual(['medalSeen', 'summarySeen']);
    expect(server.rows.get('summarySeen')?.value).toEqual(['2026-09']);

    // another device raised it; the pulse makes this one look: it adopts, and sends nothing
    server.rows.set('medalSeen', { value: 12, at: 99_999 });
    api.put.mockClear();
    await pullNow();
    expect(await kvGet('hero.medalSeen', 0)).toBe(12);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 200);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('a write that adds nothing to what the account already holds is not sent', async () => {
    server.rows.set('guestCardDismissed', { value: true, at: 500 });
    await newDevice();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await startPrefs(device);
    await kvSet('team.guestCard.dismissed', true);
    await vi.advanceTimersByTimeAsync(PUSH_DEBOUNCE_MS + 200);
    expect(api.put).not.toHaveBeenCalled();
  });

  it('more changes than one request may carry go out in several requests', async () => {
    await newDevice();
    await kvSet('howItWorks.seenStoryVersion', 6);
    await kvSet('howItWorks.seenTeamScenes', 6);
    await kvSet('howItWorks.watchedParts', [1, 2, 3]);
    await kvSet('engage.checklist.dismissed', true);
    await kvSet('engage.summary.seen', ['2026-09']);
    await kvSet('push.card.dismissed', 1_700_000_000_000);
    await kvSet('drive.offer', { dismissals: 1, lastDismissedAt: 5, welcomeAt: null, mirrorAt: null });
    await kvSet('drive.protectDismissedAt', 5);
    await kvSet('hero.giftsSeen', { ids: ['g'], at: 5 });
    await kvSet('hero.medalSeen', 5);
    await kvSet('guide.seen', ['diagnose']);
    await kvSet('hero.levelSeen', 'silver');
    await kvSet('hero.almostSeen', 'Gold');
    await kvSet('hero.inviteNudge', '2026-10-02');
    await kvSet('hero.exportInviteHiddenUntil', 1_800_000_000_000);
    await kvSet('team.guestCard.dismissed', true);
    await kvSet('sample.card.dismissed', true);
    await kvSet('billing.notified', ['n1']);
    await kvSet('team.seen.c1', 1_700_000_000_000);
    useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, doctor: 'Dr A', clinic: 'Smile', clinicWhatsApp: '+2010', defaultFormats: ['pdf'], onboarded: true });
    await startPrefs(device);
    expect(server.puts.length).toBeGreaterThanOrEqual(2);
    expect(server.puts.every((p) => p.length <= PREFS_CHANGES_MAX)).toBe(true);
    for (const key of ['seenStoryVersion', 'seenTeamScenes', 'watchedParts', 'guidesSeen', 'checklistDismissed', 'summarySeen', 'pushCardDismissedAt', 'driveOffer', 'driveProtectDismissedAt', 'giftsSeen', 'medalSeen', 'levelSeen', 'almostSeen', 'inviteNudgeDay', 'exportInviteHiddenUntil', 'guestCardDismissed', 'sampleCardDismissed', 'billingNotified', 'teamSeen', 'doctor', 'clinic']) {
      expect(server.rows.has(key), key).toBe(true);
    }
    expect(server.rows.get('teamSeen')?.value).toEqual({ c1: 1_700_000_000_000 });
  }, 20_000);

  it('almostSeen is last-write-wins: the account\'s newer pointer replaces the old one', async () => {
    server.rows.set('almostSeen', { value: 'Platinum', at: 9000 });
    await newDevice();
    await kvSet('hero.almostSeen', 'Gold');
    await startPrefs(device);
    expect(await kvGet('hero.almostSeen', null)).toBe('Platinum');
  });

  it('values that do not fit their preference are ignored, never written', async () => {
    server.rows.set('levelSeen', { value: 'Not A Level!', at: 500 });
    server.rows.set('medalSeen', { value: 'many', at: 500 });
    await newDevice();
    await startPrefs(device);
    expect(await kvGet('hero.levelSeen', null)).toBeNull();
    expect(await kvGet('hero.medalSeen', 0)).toBe(0);
  });

  it('a device without an account (engine not running) simply keeps its own memories', async () => {
    await newDevice();
    await kvSet('engage.checklist.dismissed', true);
    expect(prefsRunningFor()).toBeNull();
    expect(await kvGet('engage.checklist.dismissed', false)).toBe(true);
    expect(db.kv).toBeDefined();
  });
});

describe('the shared-case "last looked" marks', () => {
  it('are one preference: per case the later moment, the newest 60 cases', async () => {
    await newDevice();
    for (let i = 0; i < 70; i++) await kvSet(`team.seen.case${String(i).padStart(2, '0')}`, 1000 + i);
    await startPrefs(device);
    const sent = server.rows.get('teamSeen')?.value as Record<string, number>;
    expect(Object.keys(sent)).toHaveLength(60);
    expect(sent['case69']).toBe(1069);
    expect(sent['case09']).toBeUndefined();

    await newDevice();
    await kvSet('team.seen.case69', 5000); // looked at it later on this device
    await kvSet('team.seen.case00', 1);
    await startPrefs(device);
    expect(await kvGet('team.seen.case68', 0)).toBe(1068);
    expect(await kvGet('team.seen.case69', 0)).toBe(5000);
    await vi.waitFor(() => expect((server.rows.get('teamSeen')?.value as Record<string, number>)['case69']).toBe(5000), { timeout: 8000 });
  }, 20_000);
});
