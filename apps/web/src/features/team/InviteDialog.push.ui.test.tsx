import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { usePush } from '@/features/push/store';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(async () => []), sendStageNotice: vi.fn() }));
vi.mock('@/features/push/api', () => ({ pushApi: { key: vi.fn(), put: vi.fn(), remove: vi.fn() } }));

import { InviteDialog } from './InviteDialog';
import { flush, harness, setLanguage } from './testKit';
import { leadWorld, sharedWorld } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { CaseRecord } from '@/domain/types';
import type { World } from './teamHarness';

const h = harness();
let w: World | null = null;

const open = async (c: CaseRecord) => {
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(250);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  usePush.setState({ state: 'off', checked: true });
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  usePush.getState().reset();
});

describe('the "Team on this case" dialog asks about phone notifications', () => {
  it('shows the card in the hub of a shared case, and not before the case is shared', async () => {
    const before = await leadWorld();
    w = before.w;
    await open(before.c);
    expect(h.q('[data-testid="team-share-step"]')).not.toBeNull();
    expect(h.q('[data-testid="push-card"]')).toBeNull();
    await h.unmount();
    await w.cleanup();

    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    expect(h.q('[data-testid="team-hub"]')).not.toBeNull();
    expect(h.q('[data-testid="push-card"]')).not.toBeNull();
    expect(h.q('[data-testid="push-card"]')!.textContent).toContain('Get notified on this phone');
  });

  it('shows nothing when the phone is already on', async () => {
    usePush.setState({ state: 'on' });
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    expect(h.q('[data-testid="team-hub"]')).not.toBeNull();
    expect(h.q('[data-testid="push-card"]')).toBeNull();
  });
});
