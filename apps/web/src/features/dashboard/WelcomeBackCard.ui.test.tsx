import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { OFFER_KEY, type OfferState } from '@/features/drive/offer';
import { DRIVE_IDLE, useDrive } from '@/features/drive/store';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { WelcomeBackCard, WelcomeBackSkeleton, welcomeName } from './WelcomeBackCard';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), connect: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

/** The e-mail sits between invisible "isolate" marks (so it stays in one piece inside Arabic text). */
const plain = (s: string) => s.replace(/[⁦-⁩]/g, '');

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const onNewCase = vi.fn();

interface Setup {
  hint?: string | null;
  available?: boolean;
  doctor?: string;
  restore?: { done: number; total: number } | null;
}
function setUp(o: Setup = {}) {
  useSession.setState({
    status: 'signedIn',
    online: true,
    licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: o.available ?? true, templates: true } } as unknown as LicenceClaims,
    user: { id: 'u1', driveConnectedAt: '2026-10-01T10:00:00.000Z', driveAccountHint: o.hint === undefined ? 'cases@example.com' : o.hint } as never,
  });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useSettings.setState({ ...DEFAULT_SETTINGS, doctor: o.doctor ?? '' });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'disconnected', restore: o.restore ?? null, connect: mocks.connect as never });
}

async function mount(state: 'connect' | 'bringing' | 'elsewhere', casesElsewhere: number | null = 12) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <WelcomeBackCard state={state} casesElsewhere={casesElsewhere} onNewCase={onNewCase} />
      </MemoryRouter>,
    ),
  );
  // The offer record is read from the on-device database.
  await act(async () => new Promise((r) => setTimeout(r, 60)));
}
const rerender = async (state: 'connect' | 'bringing' | 'elsewhere', casesElsewhere: number | null = 12) => {
  await act(async () => root!.render(<MemoryRouter><WelcomeBackCard state={state} casesElsewhere={casesElsewhere} onNewCase={onNewCase} /></MemoryRouter>));
  await act(async () => new Promise((r) => setTimeout(r, 60)));
};
const offerRecord = async () => (await db.kv.get(OFFER_KEY))?.value as OfferState | undefined;
const byText = (text: string) => [...host!.querySelectorAll('button, a')].find((b) => b.textContent?.trim() === text) as HTMLElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  userId = `welcome-back-${++n}`;
  await openUserDb(userId);
  mocks.toast.mockClear();
  mocks.connect.mockReset();
  mocks.connect.mockResolvedValue(undefined);
  onNewCase.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useDrive.setState({ ...DRIVE_IDLE });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('welcomeName', () => {
  it('is the "Dr." and the first name, as the Home greeting writes it', () => {
    expect(welcomeName('Ahmed Hassan', false)).toBe('Dr. Ahmed');
    expect(welcomeName('Dr. Sara Nabil', false)).toBe('Dr. Sara');
    expect(welcomeName('  Dr Omar  ', false)).toBe('Dr. Omar');
    expect(welcomeName('د. منى علي', true)).toBe('د. منى');
    expect(welcomeName('Layla', false)).toBe('Dr. Layla');
  });
  it('is null when no name is set', () => {
    expect(welcomeName('', false)).toBeNull();
    expect(welcomeName('   ', true)).toBeNull();
  });
});

describe('the connect card', () => {
  it('says welcome back with the first name, the count and the Google e-mail, and offers one button', async () => {
    setUp({ doctor: 'Ahmed Hassan' });
    await mount('connect', 12);
    const card = host!.querySelector('[data-welcome-back="connect"]')!;
    expect(card.querySelector('h2')!.textContent).toBe('Welcome back, Dr. Ahmed');
    expect(plain(card.textContent!)).toContain('Your 12 cases are safe in your Google Drive (cases@example.com). Connect this device to bring them here.');
    expect(byText('Connect Google Drive')).toBeDefined();
    expect(byText('Not now')).toBeDefined();
    expect(byText('Start a new case instead')).toBeDefined();
    // It is a card on the page, never a pop-up.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('uses the singular for one case, and leaves out what is not known (no count, no e-mail, no name)', async () => {
    setUp({ doctor: '' });
    await mount('connect', 1);
    const text = () => plain(host!.querySelector('[data-welcome-back]')!.textContent!);
    expect(host!.querySelector('h2')!.textContent).toBe('Welcome back');
    expect(text()).toContain('Your case is safe in your Google Drive (cases@example.com). Connect this device to bring it here.');

    await rerender('connect', null);
    expect(text()).toContain('Your cases are safe in your Google Drive (cases@example.com). Connect this device to bring them here.');
    await rerender('connect', 0);
    expect(text()).toContain('Your cases are safe in your Google Drive (cases@example.com).');

    setUp({ hint: null });
    await rerender('connect', 7);
    expect(text()).toContain('Your 7 cases are safe in your Google Drive. Connect this device to bring them here.');
    expect(text()).not.toContain('(');
    await rerender('connect', null);
    expect(text()).toContain('Your cases are safe in your Google Drive. Connect this device to bring them here.');
  });

  it('isolates the e-mail for right-to-left text, and renders in Arabic with the right plural', async () => {
    await i18n.changeLanguage('ar');
    setUp({ doctor: 'منى علي' });
    await mount('connect', 12);
    const card = host!.querySelector('[data-welcome-back="connect"]')!;
    expect(card.querySelector('h2')!.textContent).toBe('أهلًا بعودتك، د. منى');
    expect(card.textContent).toContain('⁨cases@example.com⁩');
    expect(card.textContent).toContain('حالاتك الـ 12 محفوظة بأمان في جوجل درايف');
    expect(byText('ربط جوجل درايف')).toBeDefined();
    await rerender('connect', 1);
    expect(host!.textContent).toContain('حالتك محفوظة بأمان');
    await rerender('connect', 2);
    expect(host!.textContent).toContain('حالتاك محفوظتان بأمان');
  });

  it('Connect starts the connection with the "bring my cases" intent, and shows a calm error if Google cannot be opened', async () => {
    setUp();
    await mount('connect');
    await act(async () => byText('Connect Google Drive')!.click());
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.connect).toHaveBeenCalledWith(undefined, { intent: 'mirror' });
    expect(mocks.toast).not.toHaveBeenCalled();
    // The page is leaving for Google: the button stays busy.
    expect((byText('Connect Google Drive') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so calmly when Google cannot be opened, and lets the dentist try again', async () => {
    setUp();
    await mount('connect');
    mocks.connect.mockRejectedValueOnce(new Error('no'));
    await act(async () => byText('Connect Google Drive')!.click());
    expect(mocks.toast).toHaveBeenCalledWith(i18n.t('drive.connectFailed'), { tone: 'error' });
    // The button is usable again.
    expect((byText('Connect Google Drive') as HTMLButtonElement).disabled).toBe(false);
  });

  it('"Start a new case instead" is the ordinary new-case action, so the dentist is never blocked', async () => {
    setUp();
    await mount('connect');
    await act(async () => byText('Start a new case instead')!.click());
    expect(onNewCase).toHaveBeenCalledTimes(1);
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it('the first time it shows, the device is noted as asked (without counting as a "Not now")', async () => {
    setUp();
    expect(await offerRecord()).toBeUndefined();
    await mount('connect');
    const rec = (await offerRecord())!;
    expect(rec.mirrorAt).not.toBeNull();
    expect(rec.welcomeAt).not.toBeNull();
    expect(rec.dismissals).toBe(0);
  });

  it('"Not now" records one dismissal and turns the card into ONE quiet line, 44px high, that connects and stays', async () => {
    setUp({ doctor: 'Ahmed' });
    await mount('connect');
    await act(async () => byText('Not now')!.click());
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect((await offerRecord())!.dismissals).toBe(1);

    expect(host!.querySelector('[data-welcome-back="connect"]')).toBeNull();
    const quiet = host!.querySelector<HTMLButtonElement>('[data-welcome-back-quiet]')!;
    expect(quiet.textContent).toBe('Your cases are in your Google Drive · Connect');
    expect(quiet.className).toContain('min-h-11');
    expect(host!.querySelectorAll('h2')).toHaveLength(0);

    // A later visit (a fresh mount) still shows the line, with no 14-day silence.
    await act(async () => root!.unmount());
    host!.remove();
    await mount('connect');
    expect(host!.querySelector('[data-welcome-back-quiet]')).not.toBeNull();

    await act(async () => host!.querySelector<HTMLButtonElement>('[data-welcome-back-quiet]')!.click());
    expect(mocks.connect).toHaveBeenCalledWith(undefined, { intent: 'mirror' });
  });
});

describe('the bringing card', () => {
  it('shows the progress bar with its values for assistive technology, and the count as text', async () => {
    setUp({ restore: { done: 3, total: 12 } });
    await mount('bringing', 12);
    const card = host!.querySelector('[data-welcome-back="bringing"]')!;
    expect(card.querySelector('h2')!.textContent).toBe('Bringing your cases to this device');
    const bar = card.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('12');
    expect(bar.getAttribute('aria-valuenow')).toBe('3');
    expect(bar.getAttribute('aria-label')).toBe('Bringing your cases to this device');
    expect(card.textContent).toContain('3 of 12 cases');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('25%');
    expect(card.textContent).toContain('You can keep using the app. Photos open in full quality when you open a case.');
    // No buttons while it works.
    expect(card.querySelectorAll('button')).toHaveLength(0);
  });

  it('has no value until the total is known: an indeterminate bar and "Looking in your Google Drive…"', async () => {
    setUp({ restore: null });
    await mount('bringing', null);
    const bar = host!.querySelector('[role="progressbar"]')!;
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(bar.getAttribute('aria-valuetext')).toBe('Looking in your Google Drive…');
    expect(bar.querySelector('.bar-indeterminate')).not.toBeNull();
    expect(host!.textContent).toContain('Looking in your Google Drive…');
  });

  it('follows the store as cases arrive, uses the singular for one, and speaks Arabic', async () => {
    setUp({ restore: { done: 0, total: 1 } });
    await mount('bringing');
    expect(host!.textContent).toContain('0 of 1 case');
    expect(host!.textContent).not.toContain('0 of 1 cases');
    await act(async () => useDrive.setState({ restore: { done: 1, total: 4 } }));
    expect(host!.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('1');
    expect(host!.textContent).toContain('1 of 4 cases');

    await i18n.changeLanguage('ar');
    await act(async () => useDrive.setState({ restore: { done: 2, total: 4 } }));
    expect(host!.querySelector('h2')!.textContent).toBe('جارٍ جلب حالاتك إلى هذا الجهاز');
    expect(host!.textContent).toContain('2 من 4 حالات');
  });
});

describe('the "elsewhere" card', () => {
  it('says where the cases are, how to bring them, and offers connect, import and a new case', async () => {
    setUp({ hint: null });
    await mount('elsewhere', 5);
    const card = host!.querySelector('[data-welcome-back="elsewhere"]')!;
    expect(card.querySelector('h2')!.textContent).toBe('Your 5 cases are on your other device');
    expect(card.textContent).toContain('never on our servers');
    expect(card.textContent).toContain('open Settings → Data & privacy and connect Google Drive. Then connect it here.');
    expect(byText('Connect Google Drive here')).toBeDefined();
    expect(host!.querySelector<HTMLAnchorElement>('a[data-welcome-back-import]')!.getAttribute('href')).toBe('/settings/data');
    expect(byText('Import a backup file')).toBeDefined();
    await act(async () => byText('Start a new case')!.click());
    expect(onNewCase).toHaveBeenCalledTimes(1);
    await act(async () => byText('Connect Google Drive here')!.click());
    expect(mocks.connect).toHaveBeenCalledWith(undefined, { intent: 'mirror' });
  });

  it('uses the singular for one case; leaves out "Connect" where Drive is not available; does not note the device as asked', async () => {
    setUp({ available: false });
    await mount('elsewhere', 1);
    expect(host!.querySelector('h2')!.textContent).toBe('Your case is on your other device');
    expect(byText('Connect Google Drive here')).toBeUndefined();
    expect(byText('Import a backup file')).toBeDefined();
    expect(await offerRecord()).toBeUndefined();
  });

  it('renders in Arabic with the right plural', async () => {
    await i18n.changeLanguage('ar');
    setUp();
    await mount('elsewhere', 3);
    expect(host!.querySelector('h2')!.textContent).toBe('حالاتك الـ 3 موجودة على جهازك الآخر');
    expect(byText('استيراد ملف نسخة احتياطية')).toBeDefined();
    await rerender('elsewhere', 2);
    expect(host!.querySelector('h2')!.textContent).toBe('حالتاك موجودتان على جهازك الآخر');
  });
});

describe('the skeleton', () => {
  it('is a quiet busy block with a name for screen readers and no text of the first-case card', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<WelcomeBackSkeleton />));
    const sk = host.querySelector('[data-welcome-back-skeleton]')!;
    expect(sk.getAttribute('aria-busy')).toBe('true');
    expect(sk.getAttribute('aria-label')).toBe('Checking for your cases…');
    expect(host.textContent).not.toContain('first case');
    expect(sk.querySelectorAll('button')).toHaveLength(0);
  });
});
