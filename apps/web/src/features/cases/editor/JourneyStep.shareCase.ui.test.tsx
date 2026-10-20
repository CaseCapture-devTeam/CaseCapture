import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';
import { useSession } from '@/features/auth/session';
import { plugSampleStore, resetTeamTest, setTeams, wrapStore } from '@/features/team/testKit';
import { setTeamStore } from '@/features/team/useTeam';

const events = vi.hoisted(() => ({ trackJourneySpecialistPick: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const wait = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** The sharing dialog is its own chunk: the first test to open it waits for the chunk to arrive (it is not a fixed time). */
const waitForDialog = async () => {
  for (let i = 0; i < 40 && !document.querySelector('[role="dialog"]'); i++) await wait(100);
  await wait(100);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `share-case-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  Element.prototype.scrollIntoView = vi.fn();
  colleagues.searchDentists.mockReset();
  colleagues.sendStageNotice.mockReset();
  plugSampleStore();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  resetTeamTest();
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
async function show(): Promise<CaseRecord> {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  c.journey = { v: 1, stages: { 'p:1': { owner: 'Dr Sara Hassan', specialist: { userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' } } } };
  await db.cases.put(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><JourneyStep /></MemoryRouter>));
  await wait(60);
  return c;
}
const shareBtn = () => host!.querySelector<HTMLButtonElement>('[data-share-case]');
const notifyBtn = () => host!.querySelector<HTMLButtonElement>('[data-notify]');

describe('"Share the case" beside Notify for a picked colleague', () => {
  it('is there only while the team switch is on, and leaves Notify as it was', async () => {
    setTeams(false);
    await show();
    expect(shareBtn()).toBeNull();
    expect(notifyBtn()).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setTeams(true);
    useSession.setState({ status: 'signedIn' });
    await show();
    expect(shareBtn()).not.toBeNull();
    expect(shareBtn()!.textContent).toBe('Share the case');
    expect(shareBtn()!.getAttribute('aria-label')).toBe('Share the whole case with Dr Sara Hassan inside CaseCapture, no link needed');
    expect(notifyBtn()).not.toBeNull();
    // Notify still works the way it did.
    colleagues.sendStageNotice.mockResolvedValue(true);
    await act(async () => notifyBtn()!.click());
    await wait();
    expect(colleagues.sendStageNotice).toHaveBeenCalledTimes(1);
  });

  it('opens the sharing dialog for that colleague on that stage; a case that is not shared yet starts with the share step', async () => {
    setTeams(true);
    await show();
    await act(async () => shareBtn()!.click());
    await waitForDialog();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Share with colleagues');
    expect(dialog.textContent).toContain('You are sharing this case so Dr Sara Hassan can follow it.');
    expect(dialog.querySelector('[data-testid="team-share"]')).not.toBeNull();
  });

  it('on a case that is already shared it opens the invite form with that dentist picked and their stage ticked, and Invite adds them with no link', async () => {
    setTeams(true);
    const c = await show();
    const inviteDentist = vi.fn(async (_id: string, o: { userId: string; name: string }) => ({ userId: o.userId, name: o.name, role: 'contributor' as const, joinedAt: 1, stageIds: ['p:1'] }));
    const invite = vi.fn();
    const sample = plugSampleStore().store;
    setTeamStore(wrapStore(sample, { inviteDentist, invite }));
    const shared = { ...c, team: { id: 'TTTTTTTTTTTTTTTT', key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 } };
    await db.cases.put(shared);
    useEditor.setState({ c: shared });
    await wait(60);
    await act(async () => shareBtn()!.click());
    await waitForDialog();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="team-picked"]')!.textContent).toContain('Dr Sara Hassan');
    // The old "link only for them" card is gone.
    expect(dialog.querySelector('[data-testid="team-for-user"]')).toBeNull();
    expect(dialog.textContent).not.toContain('This link is only for');
    const ticked = [...dialog.querySelectorAll<HTMLInputElement>('[data-testid="team-add"] fieldset input[type="checkbox"]')].filter((b) => b.checked);
    expect(ticked).toHaveLength(1);
    await act(async () => dialog.querySelector<HTMLButtonElement>('[data-testid="team-add-dentist"]')!.click());
    await wait(60);
    expect(inviteDentist).toHaveBeenCalledWith(c.id, { userId: 'u-sara', name: 'Dr Sara Hassan', role: 'contributor', stageIds: ['p:1'], charts: true });
    expect(invite).not.toHaveBeenCalled();
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setTeams(true);
    await show();
    expect(shareBtn()!.textContent).toBe('مشاركة الحالة');
    await i18n.changeLanguage('en');
  });
});
