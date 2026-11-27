import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, getSpecialty, useEditor, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { setToothFinished, tapStep } from '@/features/cases/editor/journeyActions';

const mocks = vi.hoisted(() => ({ links: vi.fn(), update: vi.fn(), toast: vi.fn() }));
vi.mock('./known', async (orig) => ({ ...(await orig<typeof import('./known')>()), syncCaseLinks: mocks.links }));
vi.mock('./update', async (orig) => ({ ...(await orig<typeof import('./update')>()), updateSharedCopy: mocks.update }));
vi.mock('@/features/agreement/agreement', () => ({ ensureAgreement: async () => true, recordAgreement: async () => undefined }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: vi.fn(), trackJourneyMark: vi.fn(), trackJourneyCompleted: vi.fn() }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

import { ShareUpdateBar } from './ShareUpdateBar';
import { shareIsStale } from './update';
import { armShareUpdate, useShareUpdatePrompt, usePatientBarShown } from './updatePrompt';
import { rememberShare, type ShareLocal } from './store';
import { useAutoTrouble } from '@/features/pages/trouble';

vi.setConfig({ testTimeout: 30000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const sp = getSpecialty('ortho');
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);

const local = (over: Partial<ShareLocal> = {}): ShareLocal => ({ shareId: 'AbCdEfGhIjKlMnOp', caseId: 'x', key: KEY, hidePatient: true, scope: 'highlights', createdAt: 1000, diesAt: Date.now() + 86_400_000, sharedAt: 1000, ...over });
const link = (l: ShareLocal) => ({ id: l.shareId, local: l, dto: null });
/** This device holds the link's key (a link it made or adopted) and the server names it for the case. */
async function holds(l: ShareLocal) {
  await rememberShare(l);
  mocks.links.mockResolvedValue([link(l)]);
  return l;
}
function aCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [], '2': [] };
  // (These tests are about the bar the dentist taps: the switch that sends the page by itself is off unless a test turns it on.)
  c.shareAuto = false;
  return Object.assign(c, over);
}
const putCase = (c: CaseRecord) => useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ShareUpdateBar /></MemoryRouter>));
  await settle();
}
const bar = () => q('[data-testid="share-update-bar"]');
const click = async (el: Element | null) => {
  await act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
  await settle();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `share-bar-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useSession.setState({ online: true, licence: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.update.mockResolvedValue({ kind: 'done', dto: {}, local: local(), hasFacePhotos: false });
  useShareUpdatePrompt.setState({ caseId: null });
  usePatientBarShown.setState({ shown: false });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('is the shared copy behind?', () => {
  it('yes while the case was changed after the copy was made (an old link falls back to its creation time)', () => {
    expect(shareIsStale({ updatedAt: 2000 }, { sharedAt: 1000, createdAt: 1 })).toBe(true);
    expect(shareIsStale({ updatedAt: 1000 }, { sharedAt: 1000, createdAt: 1 })).toBe(false);
    expect(shareIsStale({ updatedAt: 500 }, { createdAt: 600 })).toBe(false);
    expect(shareIsStale({ updatedAt: 700 }, { createdAt: 600 })).toBe(true);
  });
});

describe('the "Update the shared case?" bar', () => {
  it('a tick on a done step and a finished tooth arm it for the case; a plain re-plan does not', async () => {
    const c = aCase();
    putCase(c);
    act(() => void tapStep(i18n.t.bind(i18n) as never, 'p:0', 'Extractions'));
    expect(useShareUpdatePrompt.getState().caseId).toBe(c.id);
    useShareUpdatePrompt.setState({ caseId: null });
    act(() => setToothFinished('16', 'done'));
    expect(useShareUpdatePrompt.getState().caseId).toBe(c.id);
  });

  it('shows when armed and the live link is behind; Later puts it away', async () => {
    const c = aCase({ updatedAt: 5000 });
    putCase(c);
    await holds(local({ caseId: c.id, sharedAt: 1000 }));
    await mount();
    expect(bar()).toBeNull(); // nothing finished yet
    act(() => armShareUpdate(c.id));
    await settle();
    expect(bar()!.textContent).toContain('Update the shared case?');
    expect(bar()!.textContent).toContain('The link you sent stays the same');
    await click(q('[data-testid="share-update-bar-later"]'));
    expect(bar()).toBeNull();
    expect(useShareUpdatePrompt.getState().caseId).toBeNull();
  });

  it('a case that keeps its shared link up to date by itself does not ask; when the automatic update could not send it, the bar asks again', async () => {
    const c = aCase({ updatedAt: 5000 });
    delete c.shareAuto;
    putCase(c);
    await holds(local({ caseId: c.id, sharedAt: 1000 }));
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    expect(bar()).toBeNull();
    act(() => useAutoTrouble.getState().set('share', c.id, true));
    await settle();
    expect(bar()!.textContent).toContain('Update the shared case?');
    act(() => useAutoTrouble.getState().clear());
    await settle();
    expect(bar()).toBeNull();
  });

  it('says nothing for a case with no live link, or one whose copy is up to date', async () => {
    const c = aCase({ updatedAt: 500 });
    putCase(c);
    await holds(local({ caseId: c.id, sharedAt: 1000 }));
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    expect(bar()).toBeNull();
    // a case that never had a link on this device: the server is not even asked
    const other = aCase({ updatedAt: 9000 });
    putCase(other);
    mocks.links.mockClear();
    act(() => armShareUpdate(other.id));
    await settle();
    expect(bar()).toBeNull();
    expect(mocks.links).not.toHaveBeenCalled();
  });

  it('waits while the patient page bar is on screen', async () => {
    const c = aCase({ updatedAt: 5000 });
    putCase(c);
    await holds(local({ caseId: c.id }));
    usePatientBarShown.setState({ shown: true });
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    expect(bar()).toBeNull();
    act(() => usePatientBarShown.setState({ shown: false }));
    await settle();
    expect(bar()).not.toBeNull();
  });

  it('Update replaces the copy with the same link, says so, and the bar goes', async () => {
    const c = aCase({ updatedAt: 5000 });
    putCase(c);
    const l = await holds(local({ caseId: c.id }));
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    await click(q('[data-testid="share-update-bar-update"]'));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0]![0].local).toBe(l);
    expect(mocks.toast).toHaveBeenCalledWith('Shared copy updated. The same link now shows the latest.', { tone: 'ok' });
    expect(bar()).toBeNull();
  });

  it('a link that has ended is said so; a failure keeps the bar so the dentist can try again', async () => {
    const c = aCase({ updatedAt: 5000 });
    putCase(c);
    await holds(local({ caseId: c.id }));
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    mocks.update.mockRejectedValueOnce(new Error('offline'));
    await click(q('[data-testid="share-update-bar-update"]'));
    expect(mocks.toast).toHaveBeenLastCalledWith('The shared copy could not be updated. Check your connection and try again.', { tone: 'error' });
    expect(bar()).not.toBeNull();
    mocks.update.mockResolvedValueOnce({ kind: 'gone' });
    await click(q('[data-testid="share-update-bar-update"]'));
    expect(mocks.toast).toHaveBeenLastCalledWith('This link has ended, so it cannot be updated. Make a new link.', { tone: 'error' });
    expect(bar()).toBeNull();
  });

  it('Arabic words', async () => {
    await i18n.changeLanguage('ar');
    const c = aCase({ updatedAt: 5000 });
    putCase(c);
    await holds(local({ caseId: c.id }));
    await mount();
    act(() => armShareUpdate(c.id));
    await settle();
    expect(bar()!.textContent).toContain('تحديث الحالة المشاركة؟');
    expect(q('[data-testid="share-update-bar-later"]')!.textContent).toBe('لاحقًا');
  });
});
