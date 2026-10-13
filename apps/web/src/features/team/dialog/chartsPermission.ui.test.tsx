import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

import { InviteDialog } from '../InviteDialog';
import { flush, harness, setLanguage, wrapStore } from '../testKit';
import { sharedWorld } from '../uiWorld';
import { setTeamStore } from '../useTeam';
import type { World } from '../teamHarness';

/** "May edit the tooth charts": asked of "Can edit" only, on by default, sent with the invitation, changed later in the people list and shown there. */

const h = harness();
let w: World | null = null;
type Shared = Awaited<ReturnType<typeof sharedWorld>>;

const permInForm = () => h.all('[data-testid="team-invite-form"] [data-testid="team-charts-permission"]');
const open = async (world: Shared) => {
  w = world.w;
  const c = (await db.cases.get(world.c.id))!;
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(80);
  await flush(250);
};
const rosterOf = async (world: Shared) => (await world.lead.store.listMembers(world.c.id)).find((m) => m.userId === world.col.userId)!;
const box = (el: Element | undefined | null) => el!.querySelector('input[type="checkbox"]') as HTMLInputElement;
const roleButtons = (scope: string, label: string) => h.all(`${scope} button`).filter((b) => b.textContent === label);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  colleagues.searchDentists.mockReset();
  colleagues.searchDentists.mockResolvedValue([]);
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  await setLanguage('en');
});

describe('the permission "May edit the tooth charts" in the invite forms', () => {
  it('shows only for "Can edit", with its helper line, and is on by default', async () => {
    const world = await sharedWorld({ role: 'viewer' });
    await open(world);
    // the e-mail way and the link way each hold the choice once they are opened
    await h.click(h.q('[data-testid="team-email-way"] button[aria-expanded]'));
    await h.click(h.q('[data-testid="team-link-way"] button[aria-expanded]'));
    await flush();
    const spots = permInForm();
    expect(spots).toHaveLength(2);
    for (const s of spots) {
      expect(s.textContent).toContain('May edit the tooth charts');
      expect(s.textContent).toContain('Their additions appear at once marked "waiting"; you approve or refuse them.');
      expect(box(s).checked).toBe(true);
    }
    // "Can only view": the choice goes away
    const views = roleButtons('[data-testid="team-invite-form"]', 'Can only view');
    expect(views.length).toBeGreaterThan(0);
    for (const v of views) await h.click(v);
    expect(permInForm()).toHaveLength(0);
    // and back: it is there again, still on
    for (const v of roleButtons('[data-testid="team-invite-form"]', 'Can edit')) await h.click(v);
    expect(permInForm()).toHaveLength(2);
    expect(permInForm().every((s) => box(s).checked)).toBe(true);
  });

  it('is sent with a link (on by default, off when unticked) and never for a viewer', async () => {
    const world = await sharedWorld({ role: 'viewer' });
    const spy = vi.spyOn(world.lead.store, 'invite');
    await open(world);
    await h.click(h.q('[data-testid="team-link-way"] button[aria-expanded]'));
    await flush();
    await h.click(h.q('[data-testid="team-create-link"]'));
    await flush(300);
    expect(spy.mock.calls.at(-1)![1]).toMatchObject({ role: 'contributor', charts: true });
    await h.click(h.btn(/another/i));
    await flush();
    await h.click(box(h.q('[data-testid="team-link-way"] [data-testid="team-charts-permission"]')));
    await h.click(h.q('[data-testid="team-create-link"]'));
    await flush(300);
    expect(spy.mock.calls.at(-1)![1]).toMatchObject({ role: 'contributor', charts: false });
    await h.click(h.btn(/another/i));
    await flush();
    // a new link starts with the permission on again
    expect(box(h.q('[data-testid="team-link-way"] [data-testid="team-charts-permission"]')).checked).toBe(true);
    for (const v of roleButtons('[data-testid="team-link-way"]', 'Can only view')) await h.click(v);
    await h.click(h.q('[data-testid="team-create-link"]'));
    await flush(300);
    expect(spy.mock.calls.at(-1)![1]).not.toHaveProperty('charts');
  });

  it('is sent with an invitation by e-mail', async () => {
    const world = await sharedWorld({ role: 'viewer' });
    const spy = vi.spyOn(world.lead.store, 'inviteByEmail');
    await open(world);
    await h.click(h.q('[data-testid="team-email-way"] button[aria-expanded]'));
    await flush();
    await h.type(h.q('[data-testid="team-email-input"]'), 'new.person@example.com');
    await h.click(h.q('[data-testid="team-email-send"]'));
    await flush(300);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]).toMatchObject({ email: 'new.person@example.com', role: 'contributor', charts: true });
  });
});

describe('the permission in the list of people', () => {
  it('shows a small "Tooth charts" label for a colleague who has it, with the box ticked', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true });
    await open(world);
    expect(h.q('[data-testid="team-member-charts-label"]')!.textContent).toBe('Tooth charts');
    const row = h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')!;
    expect(row.textContent).toContain('May edit the tooth charts');
    expect(box(row).checked).toBe(true);
  });

  it('shows no label and an empty box for a colleague without it', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await open(world);
    expect(h.q('[data-testid="team-member-charts-label"]')).toBeNull();
    expect(box(h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')).checked).toBe(false);
  });

  it('has no box for a colleague who can only view', async () => {
    const world = await sharedWorld({ role: 'viewer' });
    await open(world);
    expect(h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')).toBeNull();
    expect(h.q('[data-testid="team-member-charts-label"]')).toBeNull();
  });

  it('saves a change at once and the label follows; the stages are kept', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await open(world);
    const row = () => h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')!;
    await h.click(box(row()));
    await flush(400);
    expect(await rosterOf(world)).toMatchObject({ charts: true, stageIds: ['p:1'] });
    expect(h.q('[data-testid="team-member-charts-label"]')).not.toBeNull();
    expect(box(row()).checked).toBe(true);
    await h.click(box(row()));
    await flush(400);
    expect(await rosterOf(world)).toMatchObject({ charts: false, stageIds: ['p:1'] });
    expect(h.q('[data-testid="team-member-charts-label"]')).toBeNull();
  });

  it('puts the box back and says so when the save fails', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    setTeamStore(wrapStore(world.lead.store, { updateMember: async () => Promise.reject(new Error('no')) }));
    await open(world);
    const row = () => h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')!;
    await h.click(box(row()));
    await flush(400);
    expect(box(row()).checked).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith(expect.any(String), { tone: 'error' });
  });

  it('speaks Arabic', async () => {
    await setLanguage('ar');
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true });
    await open(world);
    expect(h.q('[data-testid="team-member-charts-label"]')!.textContent).toBe('مخططات الأسنان');
    expect(h.q('[data-testid="team-members"] [data-testid="team-member-charts"]')!.textContent).toContain('يمكنه تعديل مخططات الأسنان');
    await h.click(h.q('[data-testid="team-link-way"] button[aria-expanded]'));
    await flush();
    expect(permInForm().length).toBeGreaterThan(0);
  });
});
