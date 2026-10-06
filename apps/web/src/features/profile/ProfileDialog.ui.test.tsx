import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { useSession } from '@/features/auth/session';
import { ProfileDialog } from './ProfileDialog';

vi.mock('@/storage/metaDb', () => ({
  metaStore: { kvGet: vi.fn(async () => undefined), kvSet: vi.fn(async () => undefined) },
}));

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  useSession.setState({
    status: 'signedIn',
    user: { id: 'u1', governorate: null, city: null, mainSpecialty: null, clinicType: null } as never,
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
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

describe('the "Tell us about your practice" questions', () => {
  it('open on Home for a dentist who has not answered yet', async () => {
    await mountAt('/');
    expect(dialogOpen()).toBe(true);
  });

  it('never open on top of the "How it works" story', async () => {
    await mountAt('/how-it-works');
    expect(dialogOpen()).toBe(false);
  });
});
