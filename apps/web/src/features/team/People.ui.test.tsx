import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { db } from '@/storage/db';
import { useSession } from '@/features/auth/session';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import { InviteDialog } from './InviteDialog';
import { flush, harness, setLanguage, wrapStore } from './testKit';
import { sharedWorld } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { TeamStore } from './store';
import type { World } from './teamHarness';

/** The lead's list of colleagues: the stages each one can edit, ticked in place and saved at once. */

const h = harness();
let w: World | null = null;
type Shared = Awaited<ReturnType<typeof sharedWorld>>;

const text = () => h.q('[role="dialog"]')!.textContent ?? '';
const settle = (ms = 250) => flush(ms);
const boxes = () => h.all('[data-testid="team-member-stages"] input[type="checkbox"]') as HTMLInputElement[];
const ticked = () => boxes().map((b) => b.checked);
const owned = async (world: Shared) => (await world.lead.store.listMembers(world.c.id)).find((m) => m.userId === world.col.userId)!.stageIds;
const openHub = async (world: Shared) => {
  w = world.w;
  const c = (await db.cases.get(world.c.id))!;
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(60);
  await settle();
};
/** Open the hub again with the store the lead's screen talks to replaced. */
const reopenWith = async (world: Shared, over: Partial<TeamStore>) => {
  setTeamStore(wrapStore(world.lead.store, over));
  await h.unmount();
  await openHub(world);
};
const pick = async (i: number) => {
  await h.click(boxes()[i]);
  await settle(700);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  await setLanguage('en');
});

describe('the stages each colleague can edit', () => {
  it('shows one box per stage for a colleague who can edit, the stages they own ticked, each box named by its stage', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await openHub(world);
    const fs = h.q('[data-testid="team-member-stages"]')!;
    expect(fs.querySelector('legend')!.textContent).toBe('Stages Dr. Colleague can edit');
    expect(fs.textContent).toContain('On the other stages they can still comment and suggest changes.');
    const inviteTitles = h.all('[data-testid="team-invite-form"] fieldset label').map((l) => l.textContent);
    expect(boxes().map((b) => b.closest('label')!.textContent)).toEqual(inviteTitles);
    expect(boxes().length).toBeGreaterThan(2);
    expect(ticked()).toEqual(boxes().map((_, i) => i === 1));
    expect(h.q('[data-testid="team-member-viewonly"]')).toBeNull();
    expect(text()).not.toMatch(/Owns:/);
    // Every box is reachable from the keyboard and named by its stage.
    for (const b of boxes()) {
      expect(b.tabIndex).toBe(0);
      expect(b.disabled).toBe(false);
      expect(b.closest('label')!.textContent!.trim().length).toBeGreaterThan(0);
    }
  });

  it('saves a tick at once (one save for a burst of taps) and says Saved', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    const spy = vi.fn(world.lead.store.updateMember.bind(world.lead.store));
    await openHub(world);
    await reopenWith(world, { updateMember: spy });
    await h.click(boxes()[0]);
    await h.click(boxes()[2]);
    expect(spy).not.toHaveBeenCalled();
    await settle(700);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![2]).toEqual({ stageIds: ['p:0', 'p:1', 'p:2'] });
    expect(await owned(world)).toEqual(['p:0', 'p:1', 'p:2']);
    expect(mocks.toast.mock.calls.some((x) => x[0] === 'Saved')).toBe(true);
    expect(ticked().slice(0, 3)).toEqual([true, true, true]);
  });

  it('saves an untick', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:0', 'p:1'] });
    await openHub(world);
    await pick(1);
    expect(await owned(world)).toEqual(['p:0']);
    expect(ticked().slice(0, 2)).toEqual([true, false]);
  });

  it('has All and None, which tick and untick every stage', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await openHub(world);
    const all = h.btn('All')!;
    expect(all.closest('fieldset')!.querySelector('legend')!.textContent).toBe('Stages Dr. Colleague can edit');
    await h.click(all);
    await settle(700);
    expect(ticked().every(Boolean)).toBe(true);
    expect((await owned(world))!.length).toBe(boxes().length);
    await h.click(h.btn('None'));
    await settle(700);
    expect(ticked().some(Boolean)).toBe(false);
    expect(await owned(world)).toEqual([]);
  });

  it('holds the boxes while it saves (busy), then lets go', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: [] });
    let release: () => void = () => undefined;
    await openHub(world);
    await reopenWith(world, {
      updateMember: (...a: Parameters<TeamStore['updateMember']>) => new Promise<void>((res, rej) => (release = () => void world.lead.store.updateMember(...a).then(res, rej))),
    });
    await h.click(boxes()[0]);
    await settle(600);
    expect(h.q('[data-testid="team-member-stages"]')!.getAttribute('aria-busy')).toBe('true');
    expect(boxes().every((b) => b.disabled)).toBe(true);
    await act(async () => release());
    await settle(300);
    expect(h.q('[data-testid="team-member-stages"]')!.getAttribute('aria-busy')).toBeNull();
    expect(boxes().every((b) => !b.disabled)).toBe(true);
    expect(await owned(world)).toEqual(['p:0']);
  });

  it('puts the ticks back and says so when saving fails', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await openHub(world);
    await reopenWith(world, {
      updateMember: async () => {
        throw new Error('no');
      },
    });
    await pick(0);
    expect(mocks.toast.mock.calls.some((x) => String(x[0]).includes('could not be changed'))).toBe(true);
    expect(ticked().slice(0, 3)).toEqual([false, true, false]);
    expect(await owned(world)).toEqual(['p:1']);
  });

  it('a colleague who can only view has one line and no boxes', async () => {
    const world = await sharedWorld({ role: 'viewer' });
    await openHub(world);
    expect(h.all('[data-testid="team-member-stages"]')).toHaveLength(0);
    expect(h.q('[data-testid="team-member-viewonly"]')!.textContent).toBe('Sees the whole case. Cannot change anything.');
  });

  it('switching to "Can only view" and back keeps the same ticks', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:0', 'p:2'] });
    await openHub(world);
    const select = () => h.q('[data-testid="team-members"] select') as HTMLSelectElement;
    const choose = async (v: string) => {
      await act(async () => {
        select().value = v;
        select().dispatchEvent(new Event('change', { bubbles: true }));
      });
      await settle(300);
    };
    await choose('viewer');
    expect(h.all('[data-testid="team-member-stages"]')).toHaveLength(0);
    expect(world.w.server.peek(world.teamCaseId)!.members.find((m) => m.userId === world.col.userId)!.role).toBe('viewer');
    expect(await owned(world)).toEqual(['p:0', 'p:2']);
    await choose('contributor');
    expect(ticked().slice(0, 3)).toEqual([true, false, true]);
  });

  it('drops a stage that is no longer in the case on the next save', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1', 'x:gone'] });
    await openHub(world);
    expect(ticked().slice(0, 3)).toEqual([false, true, false]);
    await pick(0);
    expect(await owned(world)).toEqual(['p:0', 'p:1']);
  });

  it('reads in Arabic with no raw keys', async () => {
    await setLanguage('ar');
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    await openHub(world);
    const fs = h.q('[data-testid="team-member-stages"]')!;
    expect(fs.querySelector('legend')!.textContent).toBe('المراحل التي يستطيع Dr. Colleague تعديلها');
    expect(fs.textContent).toContain('في المراحل الأخرى ما زال يستطيع التعليق واقتراح التعديلات.');
    expect(fs.textContent).toContain('الكل');
    expect(fs.textContent).toContain('لا شيء');
    expect(text()).not.toMatch(/\{\{|team\./);
  });

  it('reads the viewer line in Arabic', async () => {
    await setLanguage('ar');
    const world = await sharedWorld({ role: 'viewer' });
    await openHub(world);
    expect(h.q('[data-testid="team-member-viewonly"]')!.textContent).toBe('يرى الحالة كاملة، ولا يستطيع تغيير شيء.');
    expect(text()).not.toMatch(/\{\{|team\./);
  });
});
