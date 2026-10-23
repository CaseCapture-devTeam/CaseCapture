import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { dropAllKept } from '@/features/export/kept';
import { releaseAll } from '@/features/export/deliver';
import { useSession } from '@/features/auth/session';
import { useReferral } from '@/features/referral/store';
import { useInviteDialog } from '@/features/referral/inviteDialogStore';
import { makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { isDeviceOnlyKey } from '@/storage/backup';
import { ExportStep } from './ExportStep';
import { EXPORT_INVITE_HIDDEN_KEY, EXPORT_INVITE_HIDE_MS } from './ExportInvite';

/** The calm invite line under the finished files (and only there): shown, hidden (invites off, failed export), dismissed for 7 days, truthful about WHEN the cases come. */

const mocks = vi.hoisted(() => ({ generateFiles: vi.fn(), authorise: vi.fn(), snapshot: vi.fn(), toast: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/sync/onlineCharge', () => ({ authoriseExport: mocks.authorise }));
vi.mock('@/features/cases/repo', async (orig) => ({ ...(await orig<typeof import('@/features/cases/repo')>()), snapshot: (...a: unknown[]) => mocks.snapshot(...a) }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));
vi.setConfig({ testTimeout: 20000 });

const DAY = 24 * 60 * 60 * 1000;
const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const gen = (format: 'pptx' | 'pdf'): GeneratedFile => ({ format, name: `Ali_CaseCapture.${format}`, mime: `application/x-${format}`, data: pic(3000, `application/x-${format}`) });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

async function seed() {
  const c = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pptx', 'pdf'] } });
  await db.cases.put(c);
  await db.photos.bulkPut([makePhoto('c1', 0)]);
  useEditor.setState({ c, photos: await db.photos.toArray(), loading: false, missing: false });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
async function unmount() {
  await act(async () => root!.unmount());
  host!.remove();
  root = host = null;
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const generateNow = async () => {
  await act(async () => generate().click());
  await settle(200);
};
const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const line = () => $('export-invite');
const waitForLine = async (ms = 4000) => {
  for (let t = 0; t < ms && !line(); t += 25) await settle(25);
};
const referral = (data: Partial<ReferralDto> | null, state: 'ready' | 'idle' | 'loading' | 'error' = 'ready') =>
  useReferral.setState({ load: vi.fn(async () => undefined), data: data ? { ...READY, ...data } : null, state });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-invite-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [gen('pptx'), gen('pdf')], errors: [] }));
  mocks.authorise.mockReset();
  mocks.authorise.mockImplementation(async () => ({ ok: true as const, charge: null }));
  mocks.snapshot.mockReset();
  mocks.snapshot.mockImplementation(async () => undefined);
  mocks.toast.mockReset();
  useSession.setState({ licence: null, online: true });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  referral({});
  URL.createObjectURL = vi.fn(() => `blob:x-${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  releaseAll();
  await dropAllKept();
  useEditor.setState({ c: null, photos: [] });
  useReferral.getState().reset();
  useInviteDialog.getState().set(false);
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the invite line after a successful export', () => {
  it('is not there before the export, and appears under the finished files once they are on screen', async () => {
    await seed();
    await render();
    expect(line()).toBeNull();
    await generateNow();
    await waitForLine();
    expect(host!.textContent).toContain('Your files are ready');
    const results = $('export-results')!;
    expect(results.contains(line())).toBe(true);
    // Under the files: after every file row, never above or between them.
    const rows = [...results.querySelectorAll('[data-file]')];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.compareDocumentPosition(line()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It is a calm note, not an alert or a dialog, so it never interrupts or covers the files.
    expect(line()!.getAttribute('role')).toBe('note');
    expect(line()!.closest('[role="dialog"]')).toBeNull();
  });

  it('says when the cases arrive, in the owner words for the trigger, never "now"', async () => {
    const lines: Record<string, string> = {
      register: 'Happy with it? Invite a colleague. You get 2 free cases when they register.',
      first_export: 'Happy with it? Invite a colleague. You get 2 free cases when they export their first case.',
      first_payment: 'Happy with it? Invite a colleague. You get 2 free cases when they make their first payment.',
    };
    for (const [trigger, expected] of Object.entries(lines)) {
      referral({ trigger: trigger as ReferralDto['trigger'] });
      await seed();
      await render();
      await generateNow();
      await waitForLine();
      expect($('export-invite-text')!.textContent, trigger).toBe(expected);
      await unmount();
    }
  });

  it('takes the number from the owner data (one free case is singular) and promises nothing when it is 0 or this month limit is reached', async () => {
    referral({ inviterCredits: 1 });
    await seed();
    await render();
    await generateNow();
    await waitForLine();
    expect($('export-invite-text')!.textContent).toBe('Happy with it? Invite a colleague. You get 1 free case when they export their first case.');
    await unmount();
    for (const data of [{ inviterCredits: 0 }, { monthlyCap: 3, rewardedThisMonth: 3 }]) {
      referral(data);
      await render();
      await settle(150);
      await waitForLine();
      expect($('export-invite-text')!.textContent).toBe('Happy with it? Invite a colleague to CaseCapture.');
      expect(line()!.textContent).not.toMatch(/free case/);
      await unmount();
    }
  });

  it('has an Invite button that opens the one shared invite pop-up', async () => {
    await seed();
    await render();
    await generateNow();
    await waitForLine();
    const open = $('export-invite-open') as HTMLButtonElement;
    expect(open.textContent).toBe('Invite a colleague');
    expect(open.getAttribute('aria-haspopup')).toBe('dialog');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    await act(async () => open.click());
    await settle(200);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1); // the chip under Generate lives on this page too: still ONE pop-up
    expect(document.querySelector('[role="dialog"] h2')!.textContent).toBe('Invite a colleague, get 2 free cases');
    expect(line()).not.toBeNull(); // opening it does not hide the line
  });

  it('is not there when invites are off, while the data is loading, or when it failed to load', async () => {
    for (const [data, state] of [[{ enabled: false }, 'ready'], [null, 'loading'], [null, 'error']] as const) {
      referral(data, state);
      await seed();
      await render();
      await generateNow();
      expect(host!.textContent, state).toContain('Your files are ready');
      expect(line(), JSON.stringify(data) + state).toBeNull();
      expect(host!.textContent).not.toContain('Happy with it');
      await unmount();
    }
  });

  it('is not there when the files could not be made (the error card shows instead)', async () => {
    mocks.generateFiles.mockImplementationOnce(async () => ({ files: [], errors: [{ format: 'pptx', message: 'bad' }, { format: 'pdf', message: 'worse' }] }));
    await seed();
    await render();
    await generateNow();
    expect($('make-error')).not.toBeNull();
    expect(line()).toBeNull();
    expect(host!.textContent).not.toContain('Happy with it');
  });

  it('is not there when the build throws', async () => {
    mocks.generateFiles.mockRejectedValueOnce(new Error('out of memory'));
    await seed();
    await render();
    await generateNow();
    expect($('make-error')).not.toBeNull();
    expect(line()).toBeNull();
  });

  it('closing it hides it, remembers for 7 days on this device only, and it stays hidden when the files are shown again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = new Date(2026, 9, 6, 12).getTime();
    vi.setSystemTime(t0);
    await seed();
    await render();
    await generateNow();
    await waitForLine();
    const hide = $('export-invite-hide') as HTMLButtonElement;
    expect(hide.getAttribute('aria-label')).toBe('Hide this suggestion for 7 days');
    await act(async () => hide.click());
    expect(line()).toBeNull();
    expect(await kvGet(EXPORT_INVITE_HIDDEN_KEY, 0)).toBe(t0 + 7 * DAY);
    expect(EXPORT_INVITE_HIDE_MS).toBe(7 * DAY);
    // Device only: this key never goes into a sync or a backup.
    expect(isDeviceOnlyKey(EXPORT_INVITE_HIDDEN_KEY)).toBe(true);
    // The files are still there, untouched.
    expect(host!.querySelectorAll('[data-file]')).toHaveLength(2);
    // Coming back to this step (the kept files are shown again) three days later: still hidden.
    await unmount();
    vi.setSystemTime(t0 + 3 * DAY);
    await render();
    await generateNow();
    expect(host!.querySelectorAll('[data-file]').length).toBeGreaterThan(0);
    expect(line()).toBeNull();
    // After the seven days it comes back.
    await unmount();
    vi.setSystemTime(t0 + 7 * DAY + 1000);
    await render();
    await generateNow();
    await waitForLine();
    expect(line()).not.toBeNull();
  });

  it('a saved "hidden until" in the future keeps it hidden from the very first look, and one in the past does not', async () => {
    await seed();
    await kvSet(EXPORT_INVITE_HIDDEN_KEY, Date.now() + DAY);
    await render();
    await generateNow();
    expect(line()).toBeNull();
    await unmount();
    await kvSet(EXPORT_INVITE_HIDDEN_KEY, Date.now() - DAY);
    await render();
    await generateNow();
    // The line waits for the saved value to be read: on a busy machine that can take longer than one settle.
    for (let i = 0; i < 40 && !line(); i++) await settle(50);
    expect(line()).not.toBeNull();
  });

  it('works in Arabic: Arabic wording with the right plural, the close button name, and logical spacing', async () => {
    await i18n.changeLanguage('ar');
    for (const [credits, expected] of [[1, 'حالة مجانية واحدة'], [2, 'حالتين مجانيتين'], [5, '5 حالات مجانية'], [12, '12 حالة مجانية']] as const) {
      referral({ inviterCredits: credits });
      await seed();
      await render();
      await generateNow();
      await waitForLine();
      expect($('export-invite-text')!.textContent, String(credits)).toBe(`سعيد بالنتيجة؟ ادعُ زميلًا. تحصل على ${expected} عندما يصدّر أول حالة له.`);
      await unmount();
    }
    referral({});
    await seed();
    await render();
    await generateNow();
    await waitForLine();
    expect($('export-invite-hide')!.getAttribute('aria-label')).toBe('إخفاء هذا الاقتراح لمدة 7 أيام');
    expect(line()!.className).not.toMatch(/\b(ml|mr|pl|pr)-/);
    await i18n.changeLanguage('en');
  });
});
