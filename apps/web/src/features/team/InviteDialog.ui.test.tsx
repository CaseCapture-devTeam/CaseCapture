import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { db } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { useSession } from '@/features/auth/session';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
const clip = vi.hoisted(() => ({ copy: vi.fn(async (_t: string) => true) }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: clip.copy }));

import { InviteDialog } from './InviteDialog';
import { TeamShareError } from './lead/share';
import { nudgeTeam } from './cache';
import { NAME_MARKER } from './teamHarness';
import { flush, harness, setLanguage, wrapStore } from './testKit';
import { leadWorld, sharedWorld, signInAs } from './uiWorld';
import { setTeamStore } from './useTeam';
import type { TeamStore } from './store';
import type { World } from './teamHarness';

const h = harness();
let w: World | null = null;

const dialog = () => h.q('[role="dialog"]')!;
const text = () => dialog().textContent ?? '';
const open = async (c: CaseRecord, props: Partial<React.ComponentProps<typeof InviteDialog>> = {}) => {
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} {...props} />);
  await flush(60);
};
const sw = (id: string) => h.q(`#${id}`) as HTMLButtonElement;
const settle = (ms = 250) => flush(ms);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
  clip.copy.mockClear();
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  await setLanguage('en');
});

/** A lead's dialog whose `share` refuses in a chosen way. */
async function refusing(err: Error) {
  const world = await leadWorld();
  w = world.w;
  const store: TeamStore = wrapStore(world.lead.store, {
    share: async () => {
      throw err;
    },
  });
  setTeamStore(store);
  await open(world.c);
  return world;
}

describe('sharing a case: the first step', () => {
  it('says what sharing is and states the truth in plain words, with no sample, demo or Google wording', async () => {
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    await open(c);
    const t = text();
    expect(h.q('[role="dialog"] h2')!.textContent).toBe('Share with colleagues');
    expect(t).toContain('Only the people you invite can open this case. It is locked on your device; CaseCapture cannot read it.');
    expect(t).toContain('Typed notes and photos are shared as they are: check them before you share.');
    expect(t).toContain('Removing a colleague stops new access. What they already saw or exported stays with them.');
    expect(t).toContain('The shared copy is removed from our server after 180 days with no activity. Your own case is never touched.');
    expect(t).not.toMatch(/demo|sample|not ready|preview|google|drive/i);
    expect(h.q('[data-testid="team-share"]')!.textContent).toBe('Share this case with colleagues');
  });

  it('starts with the patient\'s details OFF and colleague export ON, and the switches work', async () => {
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    await open(c);
    expect(sw('team-show-patient').getAttribute('aria-checked')).toBe('false');
    expect(sw('team-allow-export').getAttribute('aria-checked')).toBe('true');
    expect(text()).toContain("Show the patient's name and details");
    expect(text()).toContain('Colleagues may export this case (they pay with their own case)');
    await h.click(sw('team-show-patient'));
    expect(sw('team-show-patient').getAttribute('aria-checked')).toBe('true');
  });

  it('asks the lead to confirm that the patient agreed when the case has a face photo, and holds the button until then', async () => {
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    const face = photoCategoriesFor(getSpecialty(c.specialty)).find((x) => x.kind === 'face' || x.kind === 'profile')!;
    const [first] = await db.photos.where('caseId').equals(c.id).toArray();
    await db.photos.update(first!.id, { category: face.id });
    await open(c);
    expect(h.q('[data-testid="team-consent"]')).not.toBeNull();
    expect((h.q('[data-testid="team-share"]') as HTMLButtonElement).disabled).toBe(true);
    const box = h.q('[data-testid="team-consent"] input[type="checkbox"]') as HTMLInputElement;
    await h.click(box);
    expect((h.q('[data-testid="team-share"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('has no consent box when there is no face photo', async () => {
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    await open(c);
    expect(h.q('[data-testid="team-consent"]')).toBeNull();
    expect((h.q('[data-testid="team-share"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows what it costs: a card, and the same sentence next to the button', async () => {
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    useSession.setState({ licence: { quota: { isTrial: false, monthlyLimit: 10, used: 0 }, teamCases: { free: 2, freeLeft: 2 } } as never });
    await open(c);
    expect(h.q('[data-testid="team-cost"]')!.textContent).toContain('Your first 2 shared cases are free · 1 left after this one');
    expect(h.q('[data-testid="team-cost-foot"]')!.textContent).toContain('Your first 2 shared cases are free');
  });

  it('is held while offline, and says why', async () => {
    const { c, lead } = await leadWorld().then((x) => ((w = x.w), x));
    signInAs(lead, false);
    await open(c);
    expect((h.q('[data-testid="team-share"]') as HTMLButtonElement).disabled).toBe(true);
    expect(h.q('[data-testid="team-offline"]')!.textContent).toContain('needs a connection the first time');
  });

  it.each([
    ['offline', new TeamShareError('offline'), 'Sharing a case needs a connection the first time. Nothing was charged.'],
    ['limit', new TeamShareError('limit'), 'You have the most shared cases a dentist can have at one time.'],
    ['elsewhere', new TeamShareError('elsewhere'), 'This case is already shared from your other device. Open it there, or wait until your backup brings it to this device.'],
    ['error', new TeamShareError('error', { code: 'x' }), 'The case could not be shared just now. Nothing was lost.'],
    ['not found', new TeamShareError('not_found'), 'This case could not be found on this device.'],
  ])('says it in plain words when sharing fails: %s', async (_name, err, words) => {
    await refusing(err);
    await h.click(h.q('[data-testid="team-share"]'));
    await settle(60);
    expect(h.q('[data-testid="team-problem"]')!.textContent).toContain(words);
    expect(h.q('[data-testid="team-problem"]')!.getAttribute('role')).toBe('alert');
  });

  it('offers Try again after an error, and sharing works the second time', async () => {
    const world = await leadWorld();
    w = world.w;
    let n = 0;
    setTeamStore(
      wrapStore(world.lead.store, {
        share: async (id, o) => {
          if (n++ === 0) throw new TeamShareError('error');
          return world.lead.store.share(id, o);
        },
      }),
    );
    await open(world.c);
    await h.click(h.q('[data-testid="team-share"]'));
    await settle(60);
    await h.click(h.btn('Try again'));
    await settle();
    expect(h.q('[data-testid="team-hub"]')).not.toBeNull();
  });

  it('shows the out-of-cases card with Recharge when nothing covers it', async () => {
    await refusing(new TeamShareError('no_allowance', { reason: 'limit_reached' }));
    await h.click(h.q('[data-testid="team-share"]'));
    await settle(60);
    expect(text()).toContain('You have no cases left. Recharge to share this case with colleagues.');
    expect(h.btn(/recharge/i)).toBeDefined();
  });

  it('shares the case for real: the dialog turns into the team hub and tells the lead to invite', async () => {
    const { c, lead } = await leadWorld().then((x) => ((w = x.w), x));
    await open(c);
    await h.click(h.q('[data-testid="team-share"]'));
    await settle(400);
    expect(h.q('[data-testid="team-hub"]')).not.toBeNull();
    expect(h.q('[role="dialog"] h2')!.textContent).toBe('Team on this case');
    const saved = await db.cases.get(c.id);
    expect(saved!.team).toBeDefined();
    expect(saved!.team!.showPatient).toBe(false);
    expect(saved!.team!.allowExport).toBe(true);
    expect(mocks.toast.mock.calls.some((x) => String(x[0]).includes('Case shared'))).toBe(true);
    // Nothing readable left the device: no request carries the patient's name.
    expect(lead.calls.some((x) => x.text.includes(NAME_MARKER))).toBe(false);
  });
});

describe('a shared case: the hub', () => {
  it('shows the sync line, the two switches as they are, and an Update now button', async () => {
    const world = await sharedWorld({ showPatient: true, allowExport: false });
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    expect(h.q('[data-testid="team-sync"]')).not.toBeNull();
    expect(h.q('[data-testid="team-sync"]')!.textContent).toMatch(/Up to date|Updating/);
    expect(sw('team-show-patient').getAttribute('aria-checked')).toBe('true');
    expect(sw('team-allow-export').getAttribute('aria-checked')).toBe('false');
    expect(h.btn('Update now')).toBeDefined();
  });

  it('the export switch changes what colleagues may do, and a failed change says so', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    await h.click(sw('team-allow-export'));
    await settle(100);
    expect((await db.cases.get(world.c.id))!.team!.allowExport).toBe(false);
    expect(world.w.server.peek(world.teamCaseId)!.case.allowExport).toBe(false);
    const fail = wrapStore(world.lead.store, {
      setOptions: async () => {
        throw new Error('no');
      },
    });
    setTeamStore(fail);
    await h.unmount();
    await open((await db.cases.get(world.c.id))!);
    await settle();
    await h.click(sw('team-allow-export'));
    await settle(100);
    expect(mocks.toast.mock.calls.some((x) => String(x[0]).includes('could not be changed'))).toBe(true);
  });

  it('turning the patient\'s details ON asks first, and No leaves them off', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    mocks.confirm.mockImplementationOnce(async () => false);
    await h.click(sw('team-show-patient'));
    await settle(60);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect((await db.cases.get(world.c.id))!.team!.showPatient).toBe(false);
    await h.click(sw('team-show-patient'));
    await settle(200);
    expect((await db.cases.get(world.c.id))!.team!.showPatient).toBe(true);
  });

  it('makes an invite link with the key after the #, says it works once for 14 days, and the WhatsApp text carries no patient data', async () => {
    const world = await sharedWorld({ showPatient: true });
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    await h.click(h.q('[data-testid="team-create-link"]'));
    await settle(100);
    const url = (h.q('[data-testid="team-invite-url"]') as HTMLInputElement).value;
    expect(url).toMatch(/\/j\/[A-Za-z0-9_-]{16}#k=[A-Za-z0-9_-]{43}$/);
    expect(h.q('[data-testid="team-invite-url"]')!.getAttribute('dir')).toBe('ltr');
    expect(h.q('[data-testid="team-link-rule"]')!.textContent).toContain('This link works once, for one colleague, for 14 days.');
    const wa = h.q('[data-testid="team-whatsapp"]') as HTMLAnchorElement;
    const msg = decodeURIComponent(wa.href.split('text=')[1]!);
    expect(msg).toBe(`Dr. Lead invited you to follow a case on CaseCapture: ${url}`);
    expect(msg).not.toContain(NAME_MARKER);
    expect(wa.getAttribute('rel')).toContain('noopener');
    await h.click(h.btn('Copy'));
    expect(clip.copy).toHaveBeenCalledWith(url);
    // The key never reaches the server or a label.
    expect(world.lead.calls.some((x) => x.text.includes(url.split('#k=')[1]!))).toBe(false);
    expect(h.all('[aria-label]').some((e) => (e.getAttribute('aria-label') ?? '').includes('#k='))).toBe(false);
  });

  it('a link for "can only view" gives no stages, and one for "can edit" carries the stages ticked', async () => {
    const world = await sharedWorld();
    w = world.w;
    const spy = vi.fn(world.lead.store.invite.bind(world.lead.store));
    setTeamStore(wrapStore(world.lead.store, { invite: spy }));
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const boxes = h.all('[data-testid="team-invite-form"] fieldset input[type="checkbox"]');
    expect(boxes.length).toBeGreaterThan(1);
    await h.click(boxes[1]!);
    await h.click(h.q('[data-testid="team-create-link"]'));
    await settle(100);
    expect(spy.mock.calls[0]![1]).toMatchObject({ role: 'contributor', stageIds: ['p:1'] });
    await h.click(h.btn('Invite another colleague'));
    await h.click(h.btn('Can only view'));
    expect(h.all('[data-testid="team-invite-form"] fieldset')).toHaveLength(0);
    await h.click(h.q('[data-testid="team-create-link"]'));
    await settle(100);
    expect(spy.mock.calls[1]![1]).toMatchObject({ role: 'viewer', stageIds: [] });
  });

  it('opened for one colleague (from the Specialist field) it ticks their stage and makes a link for their account only', async () => {
    const world = await sharedWorld();
    w = world.w;
    const spy = vi.fn(world.lead.store.invite.bind(world.lead.store));
    setTeamStore(wrapStore(world.lead.store, { invite: spy }));
    await open((await db.cases.get(world.c.id))!, { forUser: { userId: world.col.userId, name: 'Dr. Colleague' }, stageId: 'p:2' });
    await settle();
    expect(h.q('[data-testid="team-for-user"]')!.textContent).toContain('This link is only for Dr. Colleague');
    const ticked = h.all('[data-testid="team-invite-form"] fieldset input[type="checkbox"]').filter((b) => (b as HTMLInputElement).checked);
    expect(ticked).toHaveLength(1);
    await h.click(h.q('[data-testid="team-create-link"]'));
    await settle(100);
    expect(spy.mock.calls[0]![1]).toMatchObject({ role: 'contributor', stageIds: ['p:2'], forUser: { userId: world.col.userId } });
    expect(world.w.server.notices.some((n) => n.type === 'shared_invited')).toBe(true);
  });

  it('lists the links waiting (what they give, when they end) and Revoke takes one away', async () => {
    const world = await sharedWorld();
    w = world.w;
    await world.w.as(world.lead, () => world.lead.store.invite(world.c.id, { role: 'viewer', stageIds: [] }));
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const pending = h.q('[data-testid="team-pending"]')!;
    expect(pending.textContent).toContain('Can only view');
    expect(pending.textContent).toMatch(/Expires /);
    await h.click(h.btn('Revoke the Can only view link'));
    await settle(100);
    expect(h.q('[data-testid="team-pending"]')!.textContent).toContain('No link is waiting.');
  });

  it('lists the colleagues with their role and stages, changes a role, and Remove tells the truth first', async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const members = h.q('[data-testid="team-members"]')!;
    expect(members.textContent).toContain('Dr. Colleague');
    expect(members.textContent).toContain('Periodontics');
    expect(members.textContent).toContain('Stages Dr. Colleague can edit');
    const select = h.q('[data-testid="team-members"] select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'viewer';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle(150);
    expect(world.w.server.peek(world.teamCaseId)!.members.find((m) => m.userId === world.col.userId)!.role).toBe('viewer');
    await h.click(h.btn('Remove Dr. Colleague'));
    await settle(150);
    const asked = mocks.confirm.mock.calls.at(-1)![0] as { body: string; title: string };
    expect(asked.title).toBe('Remove Dr. Colleague?');
    expect(asked.body).toContain('What they already saw or exported stays with them.');
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Nobody has joined yet.');
    expect(world.w.server.peek(world.teamCaseId)!.members.find((m) => m.userId === world.col.userId)!.removedAt).not.toBeNull();
  });

  it('keeps the colleague when the question is answered No', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    mocks.confirm.mockImplementationOnce(async () => false);
    await h.click(h.btn('Remove Dr. Colleague'));
    await settle(60);
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Dr. Colleague');
  });

  it('sees a colleague who joins while the dialog is open', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const col2 = world.w.person('Dr. Nour', 'ortho');
    const inv = await world.lead.store.invite(world.c.id, { role: 'viewer', stageIds: [] });
    await world.w.server.as(col2.userId).acceptInvite(inv.inviteId);
    await act(async () => nudgeTeam());
    await settle(150);
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Dr. Nour');
  });

  it('"Update now" also reads who is on the case again (a colleague who has only joined)', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const col2 = world.w.person('Dr. Nour', 'ortho');
    const inv = await world.lead.store.invite(world.c.id, { role: 'viewer', stageIds: [] });
    await world.w.server.as(col2.userId).acceptInvite(inv.inviteId);
    expect(h.q('[data-testid="team-members"]')!.textContent).not.toContain('Dr. Nour');
    await h.click(h.btn('Update now'));
    await settle(300);
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Dr. Nour');
  });

  it('Stop sharing asks first, says the truth, removes the shared copy and turns the dialog back into the first step', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    await h.click(h.q('[data-testid="team-stop"]'));
    await settle(200);
    const asked = mocks.confirm.mock.calls.at(-1)![0] as { body: string };
    expect(asked.body).toContain('Your colleagues lose access at once.');
    expect(asked.body).toContain('Your own case is not touched');
    expect(asked.body).toContain('sharing it again later is free');
    expect((await db.cases.get(world.c.id))!.team).toBeUndefined();
    expect((await db.cases.get(world.c.id))!.teamCharge?.chargedAt).toBeGreaterThan(0);
    expect(world.w.server.peek(world.teamCaseId)).toBeNull();
    expect(h.q('[data-testid="team-share-step"]')).not.toBeNull();
    expect(text()).toContain('Already paid for this case');
  });

  it('Stop and share again with a new lock makes a new team case with a new key, free of charge, and the old link dies', async () => {
    const world = await sharedWorld();
    w = world.w;
    const before = (await db.cases.get(world.c.id))!.team!;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    await h.click(h.q('[data-testid="team-relock"]'));
    await settle(600);
    const after = (await db.cases.get(world.c.id))!.team!;
    expect(after.id).not.toBe(before.id);
    expect(after.key).not.toBe(before.key);
    expect(world.w.server.peek(before.id)).toBeNull();
    expect(h.q('[data-testid="team-hub"]')).not.toBeNull();
    expect(world.lead.chargeCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Nobody has joined yet.');
  });

  it('has its heading order and labelled controls: every switch, select and link field has a name', async () => {
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    const headings = h.all('[role="dialog"] h3').map((e) => e.textContent);
    expect(headings).toEqual(expect.arrayContaining(['Invite a colleague', 'Links waiting to be used', 'Colleagues on this case', 'What colleagues may do', 'Good to know', 'Stop sharing']));
    for (const el of h.all('[role="dialog"] select, [role="dialog"] [role="switch"]')) {
      const name = el.getAttribute('aria-label') ?? el.closest('label')?.textContent ?? '';
      expect(name.trim().length).toBeGreaterThan(0);
    }
    const nameOf = (b: HTMLElement) => (b.getAttribute('aria-label') ?? (b.textContent || (b.id ? (document.querySelector(`label[for="${b.id}"]`)?.textContent ?? '') : ''))).trim();
    expect(h.all('[role="dialog"] button').filter((b) => nameOf(b).length === 0)).toHaveLength(0);
  });
});

describe('Arabic and right to left', () => {
  it('the first step and the hub read in Arabic, and the link stays left to right', async () => {
    await setLanguage('ar');
    const world = await sharedWorld();
    w = world.w;
    await open((await db.cases.get(world.c.id))!);
    await settle();
    expect(h.q('[role="dialog"] h2')!.textContent).toBe('الفريق في هذه الحالة');
    await h.click(h.q('[data-testid="team-create-link"]'));
    await settle(100);
    expect(h.q('[data-testid="team-invite-url"]')!.getAttribute('dir')).toBe('ltr');
    expect(h.q('[data-testid="team-link-rule"]')!.textContent).toContain('مرة واحدة');
    expect(text()).not.toMatch(/\{\{|team\./);
  });

  it('the first step in Arabic carries the same four truths', async () => {
    await setLanguage('ar');
    const { c } = await leadWorld().then((x) => ((w = x.w), x));
    await open(c);
    expect(h.q('[data-testid="team-truths"]')!.querySelectorAll('li')).toHaveLength(4);
    expect(text()).toContain('180 يومًا');
    expect(text()).not.toMatch(/\{\{|team\./);
  });
});
