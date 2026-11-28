import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims, ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { makeCase } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';

const track = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { ExportNudge, FIFTH_EXPORT_CARD_KEY } from './ExportNudge';

vi.setConfig({ testTimeout: 20000 });

/** The card after a dentist's fifth case: once per account, then the normal invite line is back. */

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const referral = (data: Partial<ReferralDto> | null, state: 'ready' | 'idle' | 'loading' | 'error' = 'ready') =>
  useReferral.setState({ load: vi.fn(async () => undefined), data: data ? { ...READY, ...data } : null, state });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

/** `others` exported cases besides the one on screen (whose id is `current`). */
async function seed(others: number, extra: { trashed?: number; unexported?: number; currentSaved?: boolean } = {}) {
  const rows = [];
  for (let i = 0; i < others; i++) rows.push(makeCase(`o${i}`, 5000, { exportedAt: 1000 + i }));
  for (let i = 0; i < (extra.trashed ?? 0); i++) rows.push(makeCase(`t${i}`, 5000, { exportedAt: 1000, deletedAt: 2000 }));
  for (let i = 0; i < (extra.unexported ?? 0); i++) rows.push(makeCase(`u${i}`, 5000, { exportedAt: null }));
  if (extra.currentSaved) rows.push(makeCase('current', 5000, { exportedAt: 3000 }));
  await db.cases.bulkPut(rows);
}
/** `settled`: wait until the card or the invite line is there (they need a moment to read the device); false = something that draws neither, so wait a fixed time. */
async function render(props: { onShareWork?: () => void } = { onShareWork: () => undefined }, settled = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ExportNudge caseId="current" {...props} />));
  if (!settled) return settle(700);
  for (let t = 0; t < 3000 && !card() && !line(); t += 50) await settle(50);
  await settle(100);
}
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const card = () => $('fifth-export-card');
const line = () => $('export-invite');
const flag = () => kvGet<number>(FIFTH_EXPORT_CARD_KEY, 0);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-nudge-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  track.mockClear();
  useSession.setState({ licence: null, online: true });
  referral({});
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useReferral.getState().reset();
  useInviteDialog.getState().set(false);
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('before the fifth case', () => {
  it('four cases in all (the one on screen counts): the normal invite line, no card, nothing remembered', async () => {
    await seed(3);
    await render();
    expect(card()).toBeNull();
    expect(line()).not.toBeNull();
    expect(await flag()).toBe(0);
    expect(track).not.toHaveBeenCalled();
  });
  it('cases in the bin and cases without files do not count', async () => {
    await seed(3, { trashed: 4, unexported: 4 });
    await render();
    expect(card()).toBeNull();
    expect(line()).not.toBeNull();
  });
});

describe('the fifth case', () => {
  it('shows ONE warmer card instead of the invite line: a line that five cases are done, the reward words, two actions', async () => {
    await seed(4);
    await render();
    expect(card()).not.toBeNull();
    expect(line()).toBeNull();
    expect(card()!.querySelector('h3')!.textContent).toBe('You have made 5 cases with CaseCapture');
    expect($('fifth-export-text')!.textContent).toBe('Happy with it? Invite a colleague. You get 2 free credits when they export their first case.');
    expect($('fifth-export-tell')!.textContent).toBe('Tell a colleague');
    expect($('fifth-export-share')!.textContent).toBe('Share your work');
    expect(card()!.textContent).toContain('Shown once, never again.');
    expect(card()!.textContent).not.toContain('—');
  });
  it('the case already saved among the others is not counted twice', async () => {
    await seed(3, { currentSaved: true });
    await render();
    expect(card()).toBeNull(); // 3 others + the current one = 4
    await unmount();
    await db.cases.put(makeCase('o9', 5000, { exportedAt: 1 }));
    await render();
    expect(card()).not.toBeNull(); // 5
  });
  it('is remembered for the ACCOUNT once it has been on screen a moment, and counted once (a screen rebuilt at once does not use it up unseen)', async () => {
    await seed(4);
    await render();
    expect(await flag()).toBe(0);
    expect(track).not.toHaveBeenCalledWith('fifth_export_card_shown');
    await unmount(); // rebuilt before it was seen: still there for the next time
    await render();
    expect(card()).not.toBeNull();
    await settle(1800);
    expect(await flag()).toBeGreaterThan(0);
    expect(track.mock.calls.filter((c: unknown[]) => c[0] === 'fifth_export_card_shown')).toHaveLength(1);
    await settle(150);
    expect(card()).not.toBeNull(); // it stays while the dentist reads it (the memory does not make it vanish)
    expect(track.mock.calls.filter((c: unknown[]) => c[0] === 'fifth_export_card_shown')).toHaveLength(1);
  });
  it('never again: the next time (another export, a reload, leaving and coming back) the normal invite line is back', async () => {
    await seed(4);
    await render();
    expect(card()).not.toBeNull();
    await settle(1800);
    await unmount();
    await db.cases.put(makeCase('o10', 5000, { exportedAt: 1 }));
    await render();
    expect(card()).toBeNull();
    expect(line()).not.toBeNull();
    expect(track.mock.calls.filter((c: unknown[]) => c[0] === 'fifth_export_card_shown')).toHaveLength(1);
  });
  it('a card already shown on another device (the synced memory) never shows here', async () => {
    await seed(4);
    await kvSet(FIFTH_EXPORT_CARD_KEY, 1_790_000_000_000);
    await render();
    expect(card()).toBeNull();
    expect(line()).not.toBeNull();
    expect(track).not.toHaveBeenCalled();
  });
  it('counts the server\'s tally too (cases made on other devices): a new device with one case still gets it at five', async () => {
    useSession.setState({ licence: { level: { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, cases: 7, next: null } } as unknown as LicenceClaims });
    await seed(0);
    await render();
    expect(card()).not.toBeNull();
    expect(card()!.querySelector('h3')!.textContent).toBe('You have made 7 cases with CaseCapture');
  });
});

describe('what it does', () => {
  it('"Tell a colleague" opens the existing invite pop-up (and counts the tap)', async () => {
    await seed(4);
    await render();
    await act(async () => $('fifth-export-tell')!.click());
    await settle(200);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect(track).toHaveBeenCalledWith('fifth_export_card_tap');
    expect(card()).not.toBeNull();
  });
  it('"Share your work" goes to the social picture card (and counts the tap)', async () => {
    const onShareWork = vi.fn();
    await seed(4);
    await render({ onShareWork });
    await act(async () => $('fifth-export-share')!.click());
    expect(onShareWork).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('fifth_export_card_tap');
  });
  it('"Not now" closes it for good (no invite line in its place on this screen) and it stays remembered', async () => {
    await seed(4);
    await render();
    await act(async () => $('fifth-export-later')!.click());
    await settle(300);
    expect(card()).toBeNull();
    expect(line()).toBeNull();
    expect(await flag()).toBeGreaterThan(0);
    expect(track).not.toHaveBeenCalledWith('fifth_export_card_tap');
  });
  it('the buttons are real buttons a thumb can hit (44 px on touch screens) and have no emoji', async () => {
    await seed(4);
    await render();
    for (const b of card()!.querySelectorAll('button')) {
      expect(b.className).toMatch(/pointer-coarse:h-11/);
      expect(b.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe('what it needs', () => {
  it('invites switched off: the card still comes (with Share your work only), the reward is not mentioned', async () => {
    referral({ enabled: false });
    await seed(4);
    await render();
    expect(card()).not.toBeNull();
    expect($('fifth-export-tell')).toBeNull();
    expect($('fifth-export-share')).not.toBeNull();
    expect($('fifth-export-text')).toBeNull();
  });
  it('nothing to offer (invites off and no picture card): nothing is shown and nothing is used up', async () => {
    referral({ enabled: false });
    await seed(4);
    await render({}, false);
    expect(card()).toBeNull();
    expect(await flag()).toBe(0);
  });
  it('a limit reached or a zero reward promises nothing', async () => {
    referral({ inviterCredits: 0 });
    await seed(4);
    await render();
    expect($('fifth-export-text')!.textContent).toBe('Happy with it? Invite a colleague to CaseCapture.');
  });
  it('while the invite data loads nothing flashes; the card appears when it is known', async () => {
    referral(null, 'loading');
    await seed(4);
    await render({}, false);
    expect(card()).toBeNull();
    expect(await flag()).toBe(0);
    await act(async () => referral({}));
    await settle(120);
    expect(card()).not.toBeNull();
  });
});

describe('Arabic', () => {
  it('right words, plural forms, no English left', async () => {
    await i18n.changeLanguage('ar');
    await seed(4);
    await render();
    expect(card()!.querySelector('h3')!.textContent).toBe('أنجزت 5 حالات مع CaseCapture');
    expect($('fifth-export-tell')!.textContent).toBe('أخبر زميلا');
    expect($('fifth-export-share')!.textContent).toBe('شارك عملك');
    expect(card()!.textContent).toContain('تظهر مرة واحدة فقط.');
    expect(card()!.textContent).not.toContain('Tell a colleague');
    await unmount();
    await db.cases.clear();
    await kvSet(FIFTH_EXPORT_CARD_KEY, 0);
    await seed(10);
    await render();
    expect(card()!.querySelector('h3')!.textContent).toBe('أنجزت 11 حالة مع CaseCapture');
  });
});
