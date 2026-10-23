import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { DRIVE_IDLE, useDrive } from '@/features/drive/store';
import type { PassReport } from '@/features/drive/passReport';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { initialMirror, useMirror } from '@/features/live/mirror';
import { initialLive, useLive } from '@/features/live/store';
import { useSyncStatus } from './engine';
import SyncDetailsPage from './SyncDetailsPage';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast }));

/** The Sync details screen: a read-only page made to be screenshotted, and its "Copy details" text (case ids, never patient names). */
let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

const licence = () => ({ features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true } }) as unknown as LicenceClaims;
const NOW = Date.now();
const pass = (over: Partial<PassReport> & { id: number }): PassReport => ({
  startedAt: NOW - 60_000,
  why: 'timer',
  manual: false,
  quiet: false,
  outcome: 'ok',
  errorKind: null,
  lockWaitMs: 0,
  totalMs: 3_200,
  stages: [
    { stage: 'token', ms: 120, ok: true, requests: 0, slowest: null },
    { stage: 'folder', ms: 340, ok: true, requests: 1, slowest: { kind: 'details', ms: 330, status: 200 } },
    { stage: 'look', ms: 1_200, ok: true, requests: 2, slowest: { kind: 'list', ms: 1_100, status: 200 } },
    { stage: 'restore', ms: 900, ok: true, requests: 3, slowest: { kind: 'download', ms: 600, status: 200 }, restored: 3 },
    { stage: 'send', ms: 640, ok: true, requests: 4, slowest: { kind: 'upload', ms: 400, status: 200 }, casesSent: 2, photosSent: 5 },
  ],
  requests: 10,
  slowest: { kind: 'list', ms: 1_100, status: 200 },
  restored: 3,
  casesSent: 2,
  photosSent: 5,
  ...over,
});
const timedOut = pass({
  id: 2,
  why: 'sync_now',
  manual: true,
  outcome: 'timeout',
  errorKind: 'timeout_drive',
  totalMs: 30_400,
  stages: [
    { stage: 'folder', ms: 300, ok: true, requests: 1, slowest: { kind: 'details', ms: 300, status: 200 } },
    { stage: 'look', ms: 30_100, ok: false, error: 'timeout_drive', requests: 1, slowest: { kind: 'list', ms: 30_000, status: null, failure: 'timeout' } },
  ],
  requests: 2,
  slowest: { kind: 'list', ms: 30_000, status: null, failure: 'timeout' },
  restored: 0,
  casesSent: 0,
  photosSent: 0,
});

async function seed() {
  await db.cases.put({ ...blankCase(getSpecialty('endo')), id: 'case-aaa111', patient: { ...blankCase(getSpecialty('endo')).patient, name: 'Ahmed Mohamed Ali' }, updatedAt: 5000, createdAt: 1, charge: null });
  await db.cases.put({ ...blankCase(getSpecialty('endo')), id: 'case-bbb222', patient: { ...blankCase(getSpecialty('endo')).patient, name: 'Mona Saad' }, updatedAt: 6000, driveSyncedAt: 6000, createdAt: 1, charge: null });
}
function world(over: Partial<ReturnType<typeof useDrive.getState>> = {}) {
  useSession.setState({ licence: licence(), online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES } } as never });
  useSyncStatus.setState({ pending: 0, syncing: false, lastSyncAt: null, lastError: null, nextRetryAt: null });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'idle', email: 'dr@example.com', lastBackupAt: NOW - 120_000, lastLookAt: NOW - 60_000, passes: [timedOut, pass({ id: 1 })], ...over });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <SyncDetailsPage />
      </MemoryRouter>,
    ),
  );
  // the page reads this device's database
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const text = () => host!.textContent ?? '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  toast.mockClear();
  userId = `sync-details-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useDrive.setState({ ...DRIVE_IDLE });
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the Sync details screen', () => {
  it('shows where this device stands, what is waiting (names are fine here) and the last passes with their steps', async () => {
    await seed();
    world();
    await render();
    // this device
    expect(text()).toContain('Sync details');
    expect(text()).toContain(window.location.origin);
    expect(text()).toContain('Online');
    expect(text()).toContain('Connected (dr@example.com)');
    expect(text()).toContain('Idle');
    expect(text()).toContain('Free');
    // waiting: one case not sent (the other is stamped), named
    expect(text()).toContain('Cases not sent yet');
    expect(host!.textContent).toContain('Ahmed Mohamed Ali');
    expect(host!.textContent).not.toContain('Mona Saad');
    // it says that the TEXT of that case waits, and offers to send now
    expect(host!.textContent).toContain('the text of this case is not in Google Drive yet');
    const sendNow = host!.querySelector('[data-send-now] button');
    expect(sendNow?.textContent).toContain('Send now');
    // the passes, newest first
    const cards = [...host!.querySelectorAll('[data-pass]')];
    expect(cards.map((c) => c.getAttribute('data-pass'))).toEqual(['2', '1']);
    const good = cards[1]!;
    expect(good.getAttribute('data-outcome')).toBe('ok');
    expect(good.textContent).toContain('Regular check');
    expect(good.textContent).toContain('Done');
    expect(good.textContent).toContain('Total 3.2 s');
    expect([...good.querySelectorAll('[data-stage]')].map((s) => s.getAttribute('data-stage'))).toEqual(['token', 'folder', 'look', 'restore', 'send']);
    expect(good.textContent).toContain('Sign-in check');
    expect(good.textContent).toContain('120 ms');
    expect(good.textContent).toContain('Looking at Google Drive');
    expect(good.textContent).toContain('1.2 s');
    expect(good.textContent).toContain('3 cases brought in');
    expect(good.textContent).toContain('2 cases sent');
    expect(good.textContent).toContain('5 photos sent');
    expect(good.textContent).toContain('Slowest request: list, 1.1 s, status 200');
  });

  it('the repair of small pictures shows as its own step with its own words, in English and Arabic', async () => {
    const withRepair = pass({
      id: 3,
      stages: [
        { stage: 'restore', ms: 900, ok: true, requests: 3, slowest: null, restored: 1 },
        { stage: 'repair', ms: 4_100, ok: true, requests: 9, slowest: { kind: 'download', ms: 900, status: 200 } },
      ],
    });
    world({ passes: [withRepair] });
    await render();
    const card = host!.querySelector('[data-pass="3"]')!;
    expect([...card.querySelectorAll('[data-stage]')].map((s) => s.getAttribute('data-stage'))).toEqual(['restore', 'repair']);
    expect(card.querySelector('[data-stage="repair"]')!.textContent).toContain('Thumbnails');
    expect(card.querySelector('[data-stage="repair"]')!.textContent).toContain('4.1 s');
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(host!.querySelector('[data-pass="3"] [data-stage="repair"]')!.textContent).toContain('الصور المصغّرة');
  });

  it('a pass that timed out says which step failed, its short code and the request that did not answer', async () => {
    world();
    await render();
    const card = host!.querySelector('[data-pass="2"]')!;
    expect(card.getAttribute('data-outcome')).toBe('timeout');
    expect(card.textContent).toContain('Sync now');
    expect(card.textContent).toContain('Timed out');
    expect(card.textContent).toContain('Code: timeout_drive');
    const look = card.querySelector('[data-stage="look"]')!;
    expect(look.getAttribute('data-ok')).toBe('false');
    expect(look.textContent).toContain('Failed');
    expect(look.textContent).toContain('30 s');
    expect(card.textContent).toContain('Slowest request: list, 30 s, timed out');
  });

  it('says what the last problem was in plain words, and a lock held by another tab', async () => {
    world({ status: 'error', lastError: 'timeout' });
    await render();
    expect(text()).toContain('Problem, trying again');
    expect(text()).toContain('Google Drive did not answer in time');
    await act(async () => useDrive.setState({ lock: 'other_tab' }));
    // (the lock is read from the browser: with no Web Locks here it stays what the store says until a read)
    expect(text()).toMatch(/Sync lock/);
  });

  it('nothing waiting and no passes yet: plain empty states', async () => {
    world({ passes: [] });
    await render();
    expect(text()).toContain('Nothing is waiting.');
    expect(text()).toContain('No pass has run on this device since the app opened.');
  });

  it('Google Drive not connected: only what is true for this device, no backup rows', async () => {
    world({ status: 'disconnected', email: null, passes: [] });
    await render();
    expect(text()).toContain('Not connected');
    expect(text()).not.toContain('Last backup');
    expect(text()).not.toContain('Sync lock');
  });

  it('reading the device failed: a message and "Try again" that reads again', async () => {
    world();
    const toArray = vi.spyOn(db.photoSync, 'toArray').mockRejectedValueOnce(new Error('closing'));
    await render();
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain('Could not read what is waiting on this device.');
    const retry = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    expect(retry.className).toContain('!h-11');
    await act(async () => retry.click());
    await act(async () => new Promise((r) => setTimeout(r, 60)));
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(text()).toContain('Nothing is waiting.');
    expect(toArray).toHaveBeenCalled();
  });

  it('Copy details copies the same as text: case ids and no patient names', async () => {
    await seed();
    world({ restoreHeldIds: ['case-bbb222'], restoreHeld: 1 });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await render();
    // (the names are on screen)
    expect(text()).toContain('Mona Saad');
    const button = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Copy details')!;
    await act(async () => button.click());
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(copied).toContain('CaseCapture sync details');
    expect(copied).toContain('Cases not sent yet: 1 (case-aaa111)');
    expect(copied).toContain('Cases waiting for a good moment to update: 1 (case-bbb222)');
    expect(copied).toContain('timeout_drive');
    expect(copied).toContain('#2');
    expect(copied).not.toContain('Ahmed');
    expect(copied).not.toContain('Mona');
    expect(copied).not.toContain('Saad');
    expect(toast).toHaveBeenCalledWith('Details copied. They hold no patient names.', { tone: 'ok' });
  });

  it('a clipboard that refuses says so (and the screenshot still works)', async () => {
    world();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) } });
    await render();
    const button = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Copy details')!;
    await act(async () => button.click());
    expect(toast).toHaveBeenCalledWith('Could not copy. Take a screenshot of this page instead.', { tone: 'error' });
  });

  it('the measured seconds of the last change from another device, and the requests of the last send, in English and Arabic', async () => {
    await seed();
    world({ lastArrival: { afterMs: 4_300, at: NOW - 30_000 }, lastSend: { requests: 1, at: NOW - 5_000 } });
    await render();
    expect(text()).toContain('Last change from another device');
    expect(text()).toContain('on screen about 4.3 s after it was saved (through Google Drive)');
    expect(text()).toContain('Requests in the last send');
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('آخر تغيير من جهاز آخر');
    expect(text()).toContain('ظهر على الشاشة بعد نحو');
    expect(text()).toContain('عبر جوجل درايف');
    expect(text()).toContain('عدد الطلبات في آخر إرسال');
  });

  it('the instant mirror: its state line (on, no account key, line closed) and the seconds of its last change, in English and Arabic', async () => {
    await seed();
    world();
    useLive.setState({ ...initialLive(), state: 'open', since: NOW - 10_000 });
    useMirror.setState({ ...initialMirror(), key: 'yes', serverMirror: true, driveReady: true, lineOpen: true, lastArrival: { afterMs: 900, at: NOW - 5_000 } });
    await render();
    expect(text()).toContain('Instant mirror');
    expect(text()).toContain('On');
    expect(text()).toContain('on screen about 900 ms after it was saved (instant mirror)');
    await act(async () => useMirror.setState({ key: 'no' }));
    expect(text()).toContain('Off: this device has no account key');
    await act(async () => useLive.setState({ state: 'retry' }));
    expect(text()).toContain('Off: live line closed');
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('المرآة الفورية');
    expect(text()).toContain('متوقفة: الخط المباشر مغلق');
    expect(text()).toContain('(المرآة الفورية)');
    await act(async () => useLive.setState({ state: 'open' }));
    expect(text()).toContain('متوقفة: هذا الجهاز لا يملك مفتاح الحساب');
    useLive.setState(initialLive(), true);
    useMirror.setState(initialMirror(), true);
  });

  it('where the time went: a long step shows its internet / storage / waiting split, the pass notes show the pause and the storage speed, in English and Arabic', async () => {
    await seed();
    const slow = pass({
      id: 3,
      why: 'start',
      outcome: 'ok',
      totalMs: 61_000,
      stages: [{ stage: 'token', ms: 60_000, ok: true, requests: 1, slowest: { kind: 'token', ms: 58_000, status: 200 }, split: { internet: 58_000, beforeSent: 55_000, connecting: 40_000, worker: null, storage: 1_100, storageKinds: { health: 900, writing: 200 }, slowestStorage: null, waiting: 1_000, paused: 0, refreshLock: 0 } }],
      appAgeMs: 74_000,
      timerLateMs: 68_500,
      startNotes: { signedInAt: 3_100, engineAt: 3_600, hiddenBeforeMs: 0 },
      pauses: { count: 2, totalMs: 70_000, longestMs: 58_000 },
      hiddenMs: 0,
      storageProbeMs: 1_240,
      storageProbeBusy: ['health'],
    });
    world({ passes: [slow] });
    await render();
    const card = () => host!.querySelector('[data-pass="3"]')!.textContent ?? '';
    expect(card()).toContain('Internet 58 s');
    expect(card()).toContain('Before the request left: 55 s');
    expect(card()).toContain('making a connection 40 s');
    expect(card()).toContain('Storage was busy with: health check 900 ms, writing 200 ms');
    expect(card()).toContain('Paused by the device: 2 times, 1 min 10 s in all, longest 58 s');
    expect(card()).toContain('Tab stayed on screen');
    expect(card()).toContain('Storage was slow to answer at the start: 1.2 s');
    expect(text()).toContain('First pass of this session');
    expect(text()).toContain('began 1 min 14 s after the app opened');
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(card()).toContain('الإنترنت');
    expect(card()).toContain('أوقفه الجهاز مؤقتًا');
    expect(card()).toContain('فحص الصور');
  });

  it('the device block: browser, installed or tab, storage, counts, picture check, service worker (safe words only)', async () => {
    await seed();
    world();
    await render();
    expect(text()).toContain('Browser and system');
    expect(text()).toContain('Opened as');
    expect(text()).toContain('Device storage');
    expect(text()).toContain('On this device');
    expect(text()).toContain('2 cases, 0 photos');
    expect(text()).toContain('Picture check');
    expect(text()).toContain('App helper (service worker)');
    expect(text()).not.toContain(navigator.userAgent);
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('المتصفح والنظام');
    expect(text()).toContain('فحص الصور');
  });

  it('the instant mirror: counters with the reason of every change not written; an out-of-date key says so and offers the password box', async () => {
    await seed();
    world();
    useLive.setState({ ...initialLive(), state: 'open', since: NOW - 10_000 });
    const stats = initialMirror().stats;
    useMirror.setState({
      ...initialMirror(),
      key: 'old',
      serverMirror: true,
      driveReady: true,
      lineOpen: true,
      stats: { ...stats, received: 4, sent: { count: 1, lastAt: NOW - 3_000 }, skipped: { ...stats.skipped, cannotOpen: 2, alreadyHad: 1 } },
    });
    await render();
    expect(text()).toContain('Off: this device’s account key is out of date. Type your password once to fix it.');
    expect(text()).toContain('sent 1 · received 4 · written here 0');
    expect(text()).toContain('could not open it (this device’s account key differs): 2');
    expect(text()).toContain('already had this version or a newer one: 1');
    expect(host!.querySelector('[data-mirror-key-prompt]')).not.toBeNull();
    await act(async () => useMirror.setState({ key: 'unknown' }));
    expect(text()).toContain('Not confirmed');
    expect(host!.querySelector('[data-mirror-key-prompt]')).toBeNull();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('غير مؤكدة');
    useLive.setState(initialLive(), true);
    useMirror.setState(initialMirror(), true);
  });

  it('before any change came from another device it says so', async () => {
    await seed();
    world();
    await render();
    expect(text()).toContain('Last change from another device');
    expect(text()).toContain('None yet');
  });

  it('Arabic: the same screen in natural Arabic, with the plural forms of the counts', async () => {
    await i18n.changeLanguage('ar');
    await seed();
    world();
    await render();
    expect(text()).toContain('تفاصيل المزامنة');
    expect(text()).toContain('هذا الجهاز');
    expect(text()).toContain('فحص جوجل درايف');
    expect(text()).toContain('أُرسلت حالتان'); // 2 cases sent
    expect(text()).toContain('جُلبت 3 حالات'); // 3 cases brought in
    expect(host!.querySelector('[data-pass="2"]')!.textContent).toContain('انتهت المهلة');
    expect(text()).toContain('انسخ التفاصيل');
  });
});

describe('the Sync details screen: the storage test', () => {
  const run = () => host!.querySelector<HTMLButtonElement>('[data-storage-test-run]')!;

  it('has a 44 px button; before any test it says so; a test shows the steps, each with its time, and a plain verdict', async () => {
    world();
    await render();
    expect(text()).toContain('Test this device’s storage');
    expect(text()).toContain('Not tested yet on this device.');
    expect(run().className).toContain('!h-11');
    await act(async () => run().click());
    await act(async () => new Promise((r) => setTimeout(r, 120)));
    const result = host!.querySelector('[data-storage-test-result]')!;
    expect(result).toBeTruthy();
    // An empty test device: every step ran (six rows), nothing to try for the pictures, and the verdict says so in words.
    expect(result.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(result.querySelector('[data-step="pictureReads"]')!.textContent).toContain('none to try');
    expect(result.querySelector('[data-storage-verdict]')!.textContent).toContain('nothing to measure');
    expect(run().textContent).toBe('Test again');
  });

  it('the last result stays on this device: a new visit shows it, and "Copy details" holds it', async () => {
    world();
    await render();
    await act(async () => run().click());
    await act(async () => new Promise((r) => setTimeout(r, 120)));
    await act(async () => root?.unmount());
    host?.remove();

    await render();
    expect(host!.querySelector('[data-storage-test-result]')).toBeTruthy();
    expect(text()).toContain('Last test:');

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const copy = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Copy details')!;
    await act(async () => copy.click());
    const copied = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(copied).toContain('Storage test (');
    expect(copied).toContain('picture file reads (1 byte)');
    expect(copied).toContain('Verdict:');
  });

  it('Arabic: the button, the steps and the verdict are in Arabic', async () => {
    await i18n.changeLanguage('ar');
    world();
    await render();
    expect(text()).toContain('اختبار تخزين هذا الجهاز');
    await act(async () => run().click());
    await act(async () => new Promise((r) => setTimeout(r, 120)));
    expect(host!.querySelector('[data-step="caseKeys"]')!.textContent).toContain('سرد كل الحالات');
    expect(host!.querySelector('[data-storage-verdict]')!.textContent).toContain('لا يوجد ما يُقاس');
  });
});
