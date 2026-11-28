import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { useSession } from '@/features/auth/session';
import { closeUserDb, db, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { getAccountPref } from '@/features/prefs/accountPref';
import { writeKvPref } from '@/features/prefs/kvPref';
import { usePush } from '@/features/push/store';
import { ProfileDialog, resetWelcomeForTests } from './ProfileDialog';

const meta = vi.hoisted(() => ({ kvGet: vi.fn(async (..._a: unknown[]): Promise<unknown> => undefined), kvSet: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock('@/storage/metaDb', () => ({ metaStore: meta }));
vi.mock('@/features/push/api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
let dbId = '';
let dbN = 0;
beforeEach(async () => {
  meta.kvGet.mockReset();
  meta.kvGet.mockResolvedValue(undefined);
  meta.kvSet.mockClear();
  dbId = `profile-dialog-${++dbN}`;
  await openUserDb(dbId);
  await recordExport();
  await i18n.changeLanguage('en');
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  useSession.setState({
    status: 'signedIn',
    user: { id: 'u1', governorate: null, city: null, mainSpecialty: null, clinicType: null } as never,
  });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(dbId);
});

async function mountAt(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <ProfileDialog />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const dialogOpen = () => document.body.textContent?.includes('Tell us about your practice') ?? false;

async function recordExport(sample = false) {
  await db.cases.put({
    id: sample ? 'sample-case' : 'real-case',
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
    ...(sample ? { sample: { story: 'ortho' } } : {}),
  } as never);
}

describe('the "Tell us about your practice" questions', () => {
  it('open on Home for a dentist who has not answered yet', async () => {
    await mountAt('/');
    expect(dialogOpen()).toBe(true);
  });

  it('never open on top of the "How it works" story', async () => {
    await mountAt('/how-it-works');
    expect(dialogOpen()).toBe(false);
  });

  it('wait until the dentist has exported a real case', async () => {
    await db.cases.clear();
    await mountAt('/');
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(dialogOpen()).toBe(false);
    await recordExport();
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(dialogOpen()).toBe(true);
  });

  it('do not count an export of the sample case', async () => {
    await db.cases.clear();
    await recordExport(true);
    await mountAt('/');
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(dialogOpen()).toBe(false);
  });
});

describe('the questions wait for a calmer moment', () => {
  it('do not open on top of the welcome of a case shared with the dentist (they come with the next Home)', async () => {
    await mountAt('/cases/shared/abc123');
    expect(dialogOpen()).toBe(false);
  });
});

describe('the questions are asked once per account, not once per device', () => {
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
  // A dialog that closes fades out first.
  const closed = () => act(async () => new Promise((r) => setTimeout(r, 500)));

  it('wait until the account preferences have arrived, so a second device does not ask in the first second', async () => {
    usePrefsSettled.setState({ settled: false });
    await mountAt('/');
    expect(dialogOpen()).toBe(false);
    await act(async () => usePrefsSettled.setState({ settled: true }));
    await settle();
    expect(dialogOpen()).toBe(true);
  });

  it('stay closed on a new device when the account says they were answered or skipped on another one', async () => {
    await writeKvPref('profilePromptAt', 1_700_000_000_000);
    await mountAt('/');
    await settle();
    expect(dialogOpen()).toBe(false);
  });

  it('close by themselves if the account answer arrives late, after the wait ran out', async () => {
    await mountAt('/');
    await settle();
    expect(dialogOpen()).toBe(true);
    await act(async () => writeKvPref('profilePromptAt', 1_700_000_000_000));
    await closed();
    expect(dialogOpen()).toBe(false);
  });

  it('a device that already has the local flag but no account value writes the account value once (so the next device is not asked)', async () => {
    meta.kvGet.mockResolvedValue(true);
    expect(await getAccountPref('profilePromptAt')).toBeUndefined();
    await mountAt('/');
    await settle();
    expect(dialogOpen()).toBe(false);
    const stored = await getAccountPref('profilePromptAt');
    expect(typeof stored).toBe('number');
    // Not rewritten on the next visit.
    const first = await kvGet<number>('pref.profilePromptAt', 0);
    await act(async () => root!.unmount());
    host!.remove();
    await mountAt('/');
    await settle();
    expect(await kvGet<number>('pref.profilePromptAt', 0)).toBe(first);
  });

  it('"Not now" sets both the device flag and the account value', async () => {
    await mountAt('/');
    await settle();
    const notNow = [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Not now')!;
    await act(async () => notNow.click());
    await settle();
    expect(meta.kvSet).toHaveBeenCalledWith('profilePrompt:u1', true);
    expect(typeof (await getAccountPref('profilePromptAt'))).toBe('number');
    await closed();
    expect(dialogOpen()).toBe(false);
  });
});

describe('after the questions, the last step offers phone notifications', () => {
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
  const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
  const closed = () => wait(500);
  const push = { turnOn: vi.fn() };

  beforeEach(() => {
    push.turnOn.mockReset();
    resetWelcomeForTests();
    usePush.setState({ state: 'off', checked: true, turnOn: push.turnOn });
  });
  afterEach(() => usePush.getState().reset());

  const press = async (label: string) => {
    const b = [...document.body.querySelectorAll('button')].find((x) => x.textContent === label)!;
    await act(async () => b.click());
  };

  it('"Not now" on the questions leaves the notifications step to a later visit, never stacked on the same one', async () => {
    await mountAt('/');
    await settle();
    await press('Not now');
    await closed();
    await wait(700);
    expect(document.body.textContent).not.toContain('Get notified on this phone');
    expect(meta.kvSet).toHaveBeenCalledWith('cc.notifyDeferred:u1', true);

    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    resetWelcomeForTests();
    meta.kvGet.mockImplementation(async (...args: unknown[]) => (args[0] === 'cc.notifyDeferred:u1' ? true : undefined));
    await mountAt('/');
    await settle();
    await wait(700);
    expect(document.body.textContent).toContain('Get notified on this phone');
    expect(push.turnOn).not.toHaveBeenCalled();
    await press('Turn on notifications');
    expect(push.turnOn).toHaveBeenCalledTimes(1);
  });

  it('skips the step quietly where the browser cannot do notifications (the welcome carries on)', async () => {
    usePush.setState({ state: 'unsupported' });
    await mountAt('/');
    await settle();
    await press('Not now');
    await closed();
    await wait(700);
    expect(document.body.textContent).not.toContain('Get notified on this phone');
  });
});
