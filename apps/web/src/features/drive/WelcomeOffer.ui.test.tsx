import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { ProfileDialog } from '@/features/profile/ProfileDialog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { OFFER_KEY, type OfferState } from './offer';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';
import { DriveWelcomeOffer, isEditorPath, isQuietPath } from './WelcomeOffer';

const mocks = vi.hoisted(() => ({ kvGet: vi.fn(async (): Promise<unknown> => undefined), toast: vi.fn(), connect: vi.fn(async () => undefined) }));
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: mocks.kvGet, kvSet: vi.fn(async () => undefined) } }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

const TITLE = 'Keep your cases safe';
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const done = vi.fn();

function setUp(status: DriveStatus = 'disconnected', over: { available?: boolean; ready?: boolean } = {}) {
  useSession.setState({
    status: 'signedIn',
    online: true,
    licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: over.available ?? true, templates: true } } as unknown as LicenceClaims,
    user: { id: 'u1', governorate: null, city: null, mainSpecialty: null, clinicType: null } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: over.ready ?? true, status, connect: mocks.connect });
}
async function mount(node: React.ReactNode, path = '/') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>));
}
const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Waits (in small steps, so React can render) until `cond` holds or the time is up. */
async function until(cond: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(50);
}
const body = () => document.body.textContent ?? '';
const offerOpen = () => body().includes(TITLE) || body().includes('حافظ على حالاتك بأمان');
const profileOpen = () => body().includes('Tell us about your practice');
const btn = (sel: string) => document.body.querySelector<HTMLButtonElement>(sel)!;
const record = async () => (await db.kv.get(OFFER_KEY))?.value as OfferState | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-welcome-${++n}`;
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  await openUserDb(userId);
  await db.cases.put({
    id: 'real-case',
    specialty: 'ortho',
    status: 'active',
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    syncId: 'sync-1',
    countedAt: 1,
    exportedAt: 1,
    patient: { name: 'Test' },
    plan: [],
  } as never);
  await i18n.changeLanguage('en');
  mocks.kvGet.mockReset();
  mocks.kvGet.mockResolvedValue(undefined);
  mocks.connect.mockClear();
  mocks.toast.mockClear();
  done.mockClear();
});
afterEach(async () => {
  document.querySelectorAll('[data-test-other-dialog]').forEach((e) => e.remove());
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('which pages are quiet', () => {
  it('the story, the editor (any case, any step) and the return page; not Home, the list or the templates page', () => {
    for (const p of ['/how-it-works', '/how-it-works/2', '/cases/abc', '/cases/abc/photos', '/cases/abc/export', '/oauth/drive']) expect(isQuietPath(p), p).toBe(true);
    for (const p of ['/', '/cases', '/cases/templates', '/settings/data', '/subscription']) expect(isQuietPath(p), p).toBe(false);
    expect(isEditorPath('/cases/abc/photos')).toBe(true);
    expect(isEditorPath('/cases')).toBe(false);
  });
});

describe('the welcome moment: questions first, then the offer to connect Google Drive', () => {
  it('opens ONCE, right after the "about your practice" questions are skipped, and never together with them', async () => {
    setUp();
    await mount(<ProfileDialog />);
    await until(profileOpen);
    expect(profileOpen()).toBe(true);
    expect(offerOpen()).toBe(false); // not at the same time
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
    expect(profileOpen()).toBe(false);
    // Two or three short lines, one Connect and one Not now.
    expect(body()).toContain('Your cases are copied automatically to your own Google Drive.');
    expect(body()).toContain('Get your cases back on a new phone or computer.');
    expect(body()).toContain('We never see your files.');
    expect(btn('[data-drive-welcome-connect]').textContent).toBe('Connect Google Drive');
    expect(btn('[data-drive-welcome-not-now]').textContent).toBe('Not now');
    // Full-height touch targets.
    expect(btn('[data-drive-welcome-connect]').className).toMatch(/h-12/);
    expect(btn('[data-drive-welcome-not-now]').className).toMatch(/h-12/);
  });

  it('"Not now" closes it, remembers it for this dentist on this device, and counts as a "Not now" for the later offers', async () => {
    setUp();
    await mount(<ProfileDialog />);
    await until(profileOpen);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await until(offerOpen);
    await act(async () => btn('[data-drive-welcome-not-now]').click());
    await until(() => !offerOpen());
    expect(offerOpen()).toBe(false);
    const rec = (await record())!;
    expect(rec.welcomeAt).toBeGreaterThan(0);
    expect(rec.dismissals).toBe(1);
    expect(mocks.connect).not.toHaveBeenCalled();
    // It does not come back later in the same visit.
    await sleep(1200);
    expect(offerOpen()).toBe(false);
  });

  it('Connect starts the connection (coming back to this page) and is remembered without counting as a "Not now"', async () => {
    setUp();
    await mount(<ProfileDialog />);
    await until(profileOpen);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await until(offerOpen);
    await act(async () => btn('[data-drive-welcome-connect]').click());
    await sleep(50);
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    const rec = (await record())!;
    expect(rec).toMatchObject({ dismissals: 0, lastDismissedAt: null });
    expect(rec.welcomeAt).toBeGreaterThan(0);
  });

  it('if Google cannot be opened, says so calmly and leaves the offer open to try again or skip', async () => {
    setUp();
    mocks.connect.mockRejectedValueOnce(new Error('no'));
    await mount(<ProfileDialog />);
    await until(profileOpen);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await until(offerOpen);
    await act(async () => btn('[data-drive-welcome-connect]').click());
    await sleep(50);
    expect(mocks.toast).toHaveBeenCalledWith('Could not open Google. Please try again.', { tone: 'error' });
    expect(offerOpen()).toBe(true);
    expect(btn('[data-drive-welcome-connect]').disabled).toBe(false);
  });

  it('a dentist who is already past the welcome on this device never gets it out of nowhere', async () => {
    setUp();
    mocks.kvGet.mockResolvedValue(true); // the questions were answered or skipped on an earlier visit
    await mount(<ProfileDialog />);
    await sleep(1500);
    expect(profileOpen()).toBe(false);
    expect(offerOpen()).toBe(false);
  });

  it('not when Drive is unavailable (plan, owner switch, no Google client id)', async () => {
    setUp('off', { available: false });
    await mount(<ProfileDialog />);
    await until(profileOpen);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await sleep(1500);
    expect(offerOpen()).toBe(false);
    expect(await record()).toBeUndefined();
  });

  it('not when Drive is already connected', async () => {
    setUp('idle');
    await mount(<ProfileDialog />);
    await until(profileOpen);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await sleep(1500);
    expect(offerOpen()).toBe(false);
  });

  it('waits for the connection to be looked up instead of flashing at a connected dentist', async () => {
    setUp('disconnected', { ready: false });
    await mount(<DriveWelcomeOffer onDone={done} />);
    await sleep(1200);
    expect(offerOpen()).toBe(false);
    await act(async () => useDrive.setState({ ready: true }));
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
  });
});

describe('where and when it may open', () => {
  it.each(['/how-it-works', '/cases/abc/photos', '/cases/abc/export'])('never on %s (the story or inside the case editor)', async (path) => {
    setUp();
    await mount(<DriveWelcomeOffer onDone={done} />, path);
    await sleep(1500);
    expect(offerOpen()).toBe(false);
    expect(done).not.toHaveBeenCalled(); // it waits there, without stacking, rather than giving up
  });

  it('on the Home, the case list or the templates page it opens', async () => {
    setUp();
    await mount(<DriveWelcomeOffer onDone={done} />, '/cases/templates');
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
  });

  it('never together with another dialog: it waits until the other one is closed', async () => {
    setUp();
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.setAttribute('data-test-other-dialog', '');
    document.body.appendChild(other);
    await mount(<DriveWelcomeOffer onDone={done} />);
    await sleep(1500);
    expect(offerOpen()).toBe(false);
    other.remove();
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
  });

  it('once shown (answered or not), it is never shown again to this dentist on this device', async () => {
    setUp();
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 0, lastDismissedAt: null, welcomeAt: Date.now(), mirrorAt: null } satisfies OfferState });
    await mount(<DriveWelcomeOffer onDone={done} />);
    await until(() => done.mock.calls.length > 0);
    expect(done).toHaveBeenCalledTimes(1);
    expect(offerOpen()).toBe(false);
  });
});

describe('Arabic', () => {
  it('the offer reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    setUp();
    await mount(<DriveWelcomeOffer onDone={done} />);
    await until(offerOpen);
    expect(body()).toContain('حافظ على حالاتك بأمان');
    expect(body()).toContain('تُنسخ حالاتك تلقائيًا إلى جوجل درايف الخاص بك.');
    expect(body()).toContain('استعد حالاتك على هاتف أو حاسوب جديد.');
    expect(body()).toContain('نحن لا نرى ملفاتك أبدًا.');
    expect(btn('[data-drive-welcome-connect]').textContent).toBe('ربط جوجل درايف');
    expect(btn('[data-drive-welcome-not-now]').textContent).toBe('ليس الآن');
  });
});
