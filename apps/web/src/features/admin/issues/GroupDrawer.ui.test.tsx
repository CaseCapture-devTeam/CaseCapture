import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { useAdmin } from '@/features/admin/access';
import { DEFAULT_ROLE_PERMISSIONS } from '@casecapture/shared';
import { issueDetail } from './fixture';

vi.mock('@/features/admin/api', async (orig) => ({ ...(await orig<typeof import('@/features/admin/api')>()), adminApi: { issues: { group: vi.fn(), patch: vi.fn() } } }));

import { adminApi } from '@/features/admin/api';
import { GroupDrawer } from './GroupDrawer';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  useSession.setState({ status: 'signedIn', user: { id: 'u1', role: 'owner', name: 'Owner', email: 'o@example.com' } as never });
  useAdmin.setState({
    status: 'ready',
    me: { user: { id: 'u1', name: 'Owner', email: 'o@example.com', phone: '+201000000001', role: 'owner' }, role: 'owner', permissions: [...DEFAULT_ROLE_PERMISSIONS.owner], mfa: { enabled: true } },
  });
  vi.mocked(adminApi.issues.group).mockImplementation(async (signature: string) => issueDetail(signature));
});

afterEach(() => {
  root?.unmount();
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

async function render(signature: string | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <GroupDrawer signature={signature} onClose={() => undefined} onChanged={() => undefined} />,
      </MemoryRouter>,
    ),
  );
  // Wait for useLoader to resolve and Radix dialog (with portal) to mount.
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  return () => document.body.textContent ?? '';
}

describe('GroupDrawer', () => {
  it('shows the user name next to trace identifiers', async () => {
    await i18n.changeLanguage('en');
    const text = await render('sync.failed.timeout_drive');
    expect(text()).toContain('User:');
    expect(text()).toContain('Dr Mona Said');
    expect(text()).toContain('Session:');
    expect(text()).toContain('Client trace:');
    expect(text()).toContain('Server trace:');
  });
});
