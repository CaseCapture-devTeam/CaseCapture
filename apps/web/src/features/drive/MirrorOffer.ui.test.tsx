import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { ProfileDialog } from '@/features/profile/ProfileDialog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { OFFER_KEY, type OfferState } from './offer';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';
import { MirrorOffer } from './MirrorOffer';

const mocks = vi.hoisted(() => ({ kvGet: vi.fn(async (): Promise<unknown> => undefined), toast: vi.fn(), connect: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: mocks.kvGet, kvSet: vi.fn(async () => undefined) } }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

/** The e-mail sits between invisible "isolate" marks (so it stays in one piece inside Arabic text). */
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '');
const TITLE = 'Your cases are in your Google Drive';
const BODY = 'This account backs up to Google Drive (cases@example.com). Connect on this device to bring your cases here.';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

interface Setup {
  status?: DriveStatus;
  usesDrive?: boolean;
  hint?: string | null;
  available?: boolean;
  /** A profile that still has to be answered (the first-run dialog opens). */
  profileOpen?: boolean;
}
function setUp(o: Setup = {}) {
  const usesDrive = o.usesDrive ?? true;
  useSession.setState({
    status: 'signedIn',
    online: true,
    licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: o.available ?? true, templates: true } } as unknown as LicenceClaims,
    user: {
      id: 'u1',
      governorate: o.profileOpen ? null : 'cairo',
      city: o.profileOpen ? null : 'Cairo',
      mainSpecialty: o.profileOpen ? null : 'ortho',
      clinicType: o.profileOpen ? null : 'private',
      driveConnectedAt: usesDrive ? '2026-10-01T10:00:00.000Z' : null,
      driveAccountHint: usesDrive ? (o.hint === undefined ? 'cases@example.com' : o.hint) : null,
    } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: o.status ?? 'disconnected', connect: mocks.connect as never });
}
async function mount(node: React.ReactNode, path = '/') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>));
}
const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function until(cond: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(50);
}
const body = () => plain(document.body.textContent ?? '');
const offerOpen = () => body().includes(TITLE) || body().includes('حالاتك موجودة في جوجل درايف');
const welcomeOpen = () => body().includes('Keep your cases safe');
const btn = (sel: string) => document.body.querySelector<HTMLButtonElement>(sel)!;
const record = async () => (await db.kv.get(OFFER_KEY))?.value as OfferState | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `drive-mirror-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  mocks.kvGet.mockReset();
  mocks.kvGet.mockResolvedValue(undefined);
  mocks.connect.mockClear();
  mocks.toast.mockClear();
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

describe('"Your cases are in your Google Drive"', () => {
  it('opens on a device where the account already uses Drive, with the Google e-mail, one Connect and one Not now', async () => {
    setUp();
    await mount(<MirrorOffer />);
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
    expect(body()).toContain(BODY);
    expect(btn('[data-drive-mirror-connect]').textContent).toBe('Connect Google Drive');
    expect(btn('[data-drive-mirror-not-now]').textContent).toBe('Not now');
    expect(btn('[data-drive-mirror-connect]').className).toMatch(/h-12/);
    // Asked: remembered for this device, and it counts as the welcome offer too.
    await until(() => false, 300);
    const rec = (await record())!;
    expect(rec.mirrorAt).toBeGreaterThan(0);
    expect(rec.welcomeAt).toBeGreaterThan(0);
    expect(rec.dismissals).toBe(0);
  });

  it('Connect starts the connection with the "mirror" intent, so the cases come in without another question', async () => {
    setUp();
    await mount(<MirrorOffer />);
    await until(offerOpen);
    await act(async () => btn('[data-drive-mirror-connect]').click());
    await sleep(50);
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.connect).toHaveBeenCalledWith(undefined, { intent: 'mirror' });
  });

  it('"Not now" closes it, counts as an ordinary dismissal, and it never comes back on this device', async () => {
    setUp();
    await mount(<MirrorOffer />);
    await until(offerOpen);
    await act(async () => btn('[data-drive-mirror-not-now]').click());
    await until(() => !offerOpen());
    expect(offerOpen()).toBe(false);
    await sleep(100);
    const rec = (await record())!;
    expect(rec.dismissals).toBe(1);
    expect(rec.lastDismissedAt).toBeGreaterThan(0);
    expect(mocks.connect).not.toHaveBeenCalled();
    // A later visit (a new mount, a new session): not asked again, even once the 14 days are over.
    await act(async () => root!.unmount());
    host!.remove();
    await db.kv.put({ key: OFFER_KEY, value: { ...rec, lastDismissedAt: 1 } satisfies OfferState });
    await mount(<MirrorOffer />);
    await sleep(1200);
    expect(offerOpen()).toBe(false);
  });

  it('waits behind any other dialog, and opens once it is closed (never stacked)', async () => {
    setUp();
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog');
    other.setAttribute('data-test-other-dialog', '');
    document.body.appendChild(other);
    await mount(<MirrorOffer />);
    await sleep(1300);
    expect(offerOpen()).toBe(false);
    expect(await record()).toBeUndefined(); // not asked yet, so not marked either
    other.remove();
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
  });

  it('waits on the "How it works" story and in the editor, and shows on Home', async () => {
    setUp();
    await mount(<MirrorOffer />, '/how-it-works');
    await sleep(1300);
    expect(offerOpen()).toBe(false);
    await act(async () => root!.unmount());
    host!.remove();
    await mount(<MirrorOffer />, '/cases/abc/photos');
    await sleep(1300);
    expect(offerOpen()).toBe(false);
    await act(async () => root!.unmount());
    host!.remove();
    await mount(<MirrorOffer />, '/');
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
  });

  it('is not shown after the dentist disconnected here by hand (the device is marked as asked)', async () => {
    setUp();
    await db.kv.put({ key: OFFER_KEY, value: { dismissals: 0, lastDismissedAt: null, welcomeAt: 5, mirrorAt: 5 } satisfies OfferState });
    await mount(<MirrorOffer />);
    await sleep(1300);
    expect(offerOpen()).toBe(false);
  });

  it('is not shown for an account that does not use Drive, when Drive is connected here, or when Drive is unavailable', async () => {
    for (const o of [{ usesDrive: false }, { status: 'idle' as const }, { available: false }]) {
      setUp(o);
      await mount(<MirrorOffer />);
      await sleep(1100);
      expect(offerOpen(), JSON.stringify(o)).toBe(false);
      expect(await record()).toBeUndefined();
      await act(async () => root!.unmount());
      host!.remove();
    }
  });

  it('after the first-run questions it takes the place of the welcome offer: asked once, never twice', async () => {
    setUp({ profileOpen: true });
    await mount(
      <>
        <ProfileDialog />
        <MirrorOffer />
      </>,
    );
    await until(() => body().includes('Tell us about your practice'));
    // The questions come first; the mirror dialog waits behind them.
    expect(offerOpen()).toBe(false);
    await act(async () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!.click());
    await until(offerOpen);
    expect(offerOpen()).toBe(true);
    expect(welcomeOpen()).toBe(false);
    await act(async () => btn('[data-drive-mirror-not-now]').click());
    await sleep(1300);
    expect(offerOpen()).toBe(false);
    expect(welcomeOpen()).toBe(false);
  });

  it('says it in Arabic, right to left, with the e-mail kept in one piece', async () => {
    await i18n.changeLanguage('ar');
    setUp();
    await mount(<MirrorOffer />);
    await until(offerOpen);
    expect(body()).toContain('حالاتك موجودة في جوجل درايف');
    expect(body()).toContain('هذا الحساب يحفظ نسخة احتياطية في جوجل درايف (cases@example.com). اربط جوجل درايف على هذا الجهاز لتصل حالاتك إليه.');
    expect(btn('[data-drive-mirror-connect]').textContent).toBe('ربط جوجل درايف');
    expect(btn('[data-drive-mirror-not-now]').textContent).toBe('ليس الآن');
    // The raw text carries the isolate marks around the address.
    expect(document.body.textContent).toContain('⁨cases@example.com⁩');
  });
});
