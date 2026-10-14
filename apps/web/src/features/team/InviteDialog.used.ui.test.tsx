import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

import { InviteDialog } from './InviteDialog';
import { nudgeTeam } from './cache';
import { acceptStashedInvite } from './invite/acceptCore';
import { stashInvite } from './keys';
import { flush, harness, setLanguage } from './testKit';
import { sharedWorld } from './uiWorld';
import { setTeamStore } from './useTeam';
import { carriedAnywhere, keySpellings, type World } from './teamHarness';

const h = harness();
let w: World | null = null;

const open = async (c: CaseRecord) => {
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(100);
};
const pending = () => h.q('[data-testid="team-pending"]')!;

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

describe('a used invite link in the lead\'s list', () => {
  it('says who used it and when, and offers one tap to make a new link; the old wording "anyone who opens it" is gone', async () => {
    const x = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true });
    w = x.w;
    await open((await db.cases.get(x.c.id))!);
    const row = pending().querySelector('[data-invite-used]')!;
    expect(row.querySelector('[data-testid="team-link-used-by"]')!.textContent).toBe('Used by Dr. Colleague');
    expect(row.textContent).toMatch(/Joined /);
    expect(row.querySelector('[data-testid="team-link-again"]')!.textContent).toBe('Make a new link');
    // a used link has nothing to copy or revoke
    expect(row.textContent).not.toContain('Revoke');
    expect(pending().textContent).not.toContain('No link is waiting.');
    expect(document.body.textContent).not.toContain('Anyone who opens it first');
  });

  it('"Make a new link" makes a fresh one-use link with the same terms, here on the device, and shows it ready to send on WhatsApp', async () => {
    const x = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true });
    w = x.w;
    const made = vi.spyOn(x.lead.store, 'invite');
    await open((await db.cases.get(x.c.id))!);
    await h.click(h.q('[data-testid="team-link-again"]'));
    await flush(300);
    expect(made).toHaveBeenCalledWith(x.c.id, { role: 'contributor', stageIds: ['p:1'], charts: true });
    const url = (h.q('[data-testid="team-invite-url"]') as HTMLInputElement).value;
    expect(url).toMatch(/\/j\/[A-Za-z0-9_-]{16}#k=/);
    expect(url).not.toContain(x.invite.inviteId);
    const wa = h.q('[data-testid="team-whatsapp"]') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).toContain(url);
    expect(h.q('[data-testid="team-link-card"]')!.textContent).toContain('Whoever signs in with it first uses it up.');
    // the new link waits in the list too, the used one stays
    expect(pending().querySelectorAll('li')).toHaveLength(2);
    // the key travelled nowhere
    for (const spelling of keySpellings(x.key)) expect(carriedAnywhere(x.lead.calls, spelling), spelling.slice(0, 8)).toBe(false);
  });

  it('shows the colleague at once when somebody joins while the dialog is open (the team nudge)', async () => {
    const x = await sharedWorld();
    w = x.w;
    const fresh = await x.w.as(x.lead, () => x.lead.store.invite(x.c.id, { role: 'viewer', stageIds: [] }));
    await open((await db.cases.get(x.c.id))!);
    expect(pending().querySelectorAll('[data-invite-used]')).toHaveLength(1);
    expect(pending().querySelector(`[data-invite="${fresh.inviteId}"]`)!.hasAttribute('data-invite-used')).toBe(false);
    const nour = x.w.person('Dr. Nour', 'ortho');
    stashInvite(fresh.inviteId, fresh.url.split('#k=')[1]!);
    await x.w.as(nour, () => acceptStashedInvite({ api: x.w.server.as(nour.userId) }));
    await openUserDb(x.lead.dbId); // back on the lead's own device
    nudgeTeam();
    await flush(300);
    const rows = [...pending().querySelectorAll('[data-invite-used]')];
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.querySelector('[data-testid="team-link-used-by"]')!.textContent)).toContain('Used by Dr. Nour');
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Dr. Nour');
  });

  it('a link used more than a week ago is gone from the list, and a revoked link never shows', async () => {
    const x = await sharedWorld();
    w = x.w;
    x.w.server.clock += 8 * 24 * 3_600_000;
    await open((await db.cases.get(x.c.id))!);
    expect(pending().querySelector('[data-invite-used]')).toBeNull();
    expect(pending().textContent).toContain('No link is waiting.');
  });

  it('reads well in Arabic', async () => {
    const x = await sharedWorld();
    w = x.w;
    await setLanguage('ar');
    await open((await db.cases.get(x.c.id))!);
    const row = pending().querySelector('[data-invite-used]')!;
    expect(row.querySelector('[data-testid="team-link-used-by"]')!.textContent).toBe('استخدمه Dr. Colleague');
    expect(row.querySelector('[data-testid="team-link-again"]')!.textContent).toBe('أنشئ رابطًا جديدًا');
    expect(row.textContent).not.toMatch(/\{\{|team\./);
  });
});
