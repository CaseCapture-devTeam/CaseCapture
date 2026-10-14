import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '@/features/auth/session';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

import { InviteDialog } from './InviteDialog';
import { flush, harness, setLanguage, wrapStore } from './testKit';
import { sharedWorld } from './uiWorld';
import { setTeamStore } from './useTeam';
import { TeamInviteError, type TeamStore } from './store';
import { carriedAnywhere, keySpellings, type World } from './teamHarness';

const h = harness();
let w: World | null = null;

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

/** The way is a shared SectionFold now (it was a native <details>): open means its header button says so. */
const isOpen = (el: Element) => el.querySelector('button[aria-expanded]')!.getAttribute('aria-expanded') === 'true';
const wayEl = () => h.q('[data-testid="team-email-way"]') as HTMLElement;
const input = () => h.q('[data-testid="team-email-input"]') as HTMLInputElement;
const sendBtn = () => h.q('[data-testid="team-email-send"]') as HTMLButtonElement;

async function open(c: CaseRecord) {
  await h.mount(<InviteDialog open onOpenChange={() => undefined} c={c} />);
  await flush(80);
}
async function openWay() {
  if (!isOpen(wayEl())) await h.click(wayEl().querySelector('button[aria-expanded]'));
  await flush();
}

describe('invite by e-mail (the third way)', () => {
  it('is folded away until it is asked for, and then holds one address field, the role and stages, and one honest hint', async () => {
    const x = await sharedWorld();
    w = x.w;
    await open(x.c);
    expect(wayEl().querySelector('button[aria-expanded]')!.textContent).toBe('Invite by e-mail');
    expect(input()).toBeNull();
    await openWay();
    expect(input().type).toBe('email');
    expect(input().getAttribute('dir')).toBe('ltr');
    expect(wayEl().textContent).toContain('If they are new to CaseCapture, the case opens for them after they create an account and one of your devices has been online.');
    expect(wayEl().querySelectorAll('fieldset input[type="checkbox"]').length).toBeGreaterThan(1);
    expect(sendBtn().textContent).toBe('Send invitation');
  });

  it('refuses an address that does not look right, without asking the server', async () => {
    const x = await sharedWorld();
    w = x.w;
    const spy = vi.spyOn(x.lead.store, 'inviteByEmail');
    await open(x.c);
    await openWay();
    await h.click(sendBtn());
    expect(h.q('[data-testid="team-email-invalid"]')!.textContent).toBe('That e-mail address does not look right.');
    await h.type(input(), 'dr.nour@');
    await h.click(sendBtn());
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(spy).not.toHaveBeenCalled();
  });

  it('sends the invitation (address in lower case, the chosen stages) and says the same sentence whether or not the address has an account', async () => {
    const x = await sharedWorld();
    w = x.w;
    w.server.addUser('1a2b3c4d-0000-4000-8000-000000000099', 'Dr. Known', 'perio', null, 'known@example.com');
    const spy = vi.spyOn(x.lead.store, 'inviteByEmail');
    await open(x.c);
    await openWay();
    await h.type(input(), ' New.Dentist@Example.com ');
    await h.click(wayEl().querySelector('fieldset input[type="checkbox"]'));
    await h.click(sendBtn());
    await flush(300);
    expect(spy).toHaveBeenCalledWith(x.c.id, { email: 'new.dentist@example.com', role: 'contributor', stageIds: [expect.stringMatching(/^p:/)], charts: true });
    const first = h.q('[data-testid="team-email-sent"]')!.textContent;
    expect(first).toBe('Invitation sent to new.dentist@example.com. They get an e-mail with your name.');
    // the field is empty again, and an address with an account reads exactly the same
    expect(input().value).toBe('');
    await h.type(input(), 'known@example.com');
    await h.click(sendBtn());
    await flush(300);
    expect(h.q('[data-testid="team-email-sent"]')!.textContent).toBe(first!.replace('new.dentist@example.com', 'known@example.com'));
    // one invitation waits (a row with Cancel), the known dentist is simply a member
    const row = h.q('[data-testid="team-email-invites"] [data-email-invite]')!;
    expect(row.textContent).toContain('new.dentist@example.com');
    expect(row.textContent).toContain('Invited by e-mail · waiting');
    expect(h.all('[data-testid="team-email-invites"] [data-email-invite]')).toHaveLength(1);
    expect(h.q('[data-testid="team-members"]')!.textContent).toContain('Dr. Known');
  });

  it('cancels a waiting invitation', async () => {
    const x = await sharedWorld();
    w = x.w;
    await x.lead.store.inviteByEmail(x.c.id, { email: 'wait@example.com', role: 'viewer', stageIds: [] });
    await open(x.c);
    expect(h.q('[data-testid="team-email-invites"]')!.textContent).toContain('wait@example.com');
    await h.click(h.btn('Cancel the invitation to wait@example.com'));
    await flush(200);
    expect(h.q('[data-testid="team-email-invites"]')).toBeNull();
    expect(w.server.emailInvitesOf(x.teamCaseId).every((i) => i.revoked)).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith('Invitation cancelled', { tone: 'ok' });
  });

  it('says why an invitation did not go: too many waiting, too many today, offline (with Try again), anything else', async () => {
    const x = await sharedWorld();
    w = x.w;
    const fail = vi.fn<TeamStore['inviteByEmail']>();
    setTeamStore(wrapStore(x.lead.store, { inviteByEmail: fail }));
    await open(x.c);
    await openWay();
    await h.type(input(), 'a@b.co');
    const problem = () => h.q('[data-testid="team-email-problem"]')!.textContent ?? '';
    fail.mockRejectedValueOnce(new TeamInviteError('email_full'));
    await h.click(sendBtn());
    await flush();
    expect(problem()).toContain('This case already has many invitations waiting. Cancel one first.');
    fail.mockRejectedValueOnce(new TeamInviteError('email_daily'));
    await h.click(sendBtn());
    await flush();
    expect(problem()).toContain('You have sent many invitations today. Try again tomorrow.');
    expect(problem()).not.toContain('Try again.');
    fail.mockRejectedValueOnce(new TeamInviteError('offline'));
    await h.click(sendBtn());
    await flush();
    expect(problem()).toContain('You are offline.');
    fail.mockRejectedValueOnce(new Error('boom'));
    await h.click(h.btn('Try again'));
    await flush();
    expect(problem()).toContain('The invitation could not be sent. Try again.');
    fail.mockResolvedValueOnce(undefined);
    await h.click(h.btn('Try again'));
    await flush();
    expect(h.q('[data-testid="team-email-problem"]')).toBeNull();
    expect(h.q('[data-testid="team-email-sent"]')).not.toBeNull();
  });

  it('reads well in Arabic (the address stays left to right)', async () => {
    const x = await sharedWorld();
    w = x.w;
    await setLanguage('ar');
    await open(x.c);
    expect(wayEl().querySelector('button[aria-expanded]')!.textContent).toBe('الدعوة بالبريد الإلكتروني');
    await openWay();
    expect(input().getAttribute('dir')).toBe('ltr');
    await h.type(input(), 'x');
    await h.click(sendBtn());
    expect(h.q('[data-testid="team-email-invalid"]')!.textContent).toBe('يبدو أن عنوان البريد الإلكتروني غير صحيح.');
    await h.type(input(), 'dr@example.com');
    await h.click(sendBtn());
    await flush(300);
    expect(h.q('[data-testid="team-email-sent"]')!.textContent).toBe('أُرسلت الدعوة إلى dr@example.com. سيصله بريد إلكتروني يحمل اسمك.');
  });
});

describe('invite by e-mail: "Also send the link on WhatsApp"', () => {
  it('appears only after an invitation went; one tap makes a one-use link ON THIS DEVICE with the same terms, WhatsApp text ready', async () => {
    const x = await sharedWorld();
    w = x.w;
    await open(x.c);
    await openWay();
    expect(h.q('[data-testid="team-email-also"]')).toBeNull();
    await h.type(input(), 'new.dentist@example.com');
    await h.click(wayEl().querySelector('fieldset input[type="checkbox"]'));
    await h.click(sendBtn());
    await flush(300);
    expect(h.q('[data-testid="team-email-sent"]')).not.toBeNull();
    const also = h.q('[data-testid="team-email-also-whatsapp"]') as HTMLButtonElement;
    expect(also.textContent).toBe('Also send the link on WhatsApp');
    expect(h.q('[data-testid="team-email-also"]')!.textContent).toContain('The e-mail itself never has the link to the case.');
    const made = vi.spyOn(x.lead.store, 'invite');
    await h.click(also);
    await flush(300);
    expect(made).toHaveBeenCalledWith(x.c.id, { role: 'contributor', stageIds: [expect.stringMatching(/^p:/)], charts: true });
    const url = (wayEl().querySelector('[data-testid="team-invite-url"]') as HTMLInputElement).value;
    expect(url).toMatch(/^https:\/\/app\.example\/j\/[A-Za-z0-9_-]{16}#k=[A-Za-z0-9_-]+$/);
    const wa = wayEl().querySelector('[data-testid="team-whatsapp"]') as HTMLAnchorElement;
    expect(wa.href.startsWith('https://wa.me/')).toBe(true);
    expect(decodeURIComponent(wa.href)).toContain(url);
    expect(wayEl().textContent).toContain('Link for new.dentist@example.com');
  });

  it('the key stays on the device: neither the e-mail request nor the link request carries it, and the e-mail address never goes in the link request', async () => {
    const x = await sharedWorld();
    w = x.w;
    await open(x.c);
    await openWay();
    await h.type(input(), 'new.dentist@example.com');
    await h.click(sendBtn());
    await flush(300);
    await h.click(h.q('[data-testid="team-email-also-whatsapp"]'));
    await flush(300);
    const url = (wayEl().querySelector('[data-testid="team-invite-url"]') as HTMLInputElement).value;
    const key = url.split('#k=')[1]!;
    expect(key.length).toBeGreaterThan(20);
    for (const spelling of keySpellings(key)) expect(carriedAnywhere(x.lead.calls, spelling), spelling.slice(0, 8)).toBe(false);
    const linkCall = x.lead.calls.filter((c) => c.method === 'createInvite').at(-1)!;
    expect(linkCall.text).not.toContain('new.dentist@example.com');
    const mailCall = x.lead.calls.find((c) => c.method === 'inviteByEmail')!;
    expect(mailCall.text).not.toContain('#k=');
    expect(mailCall.text).not.toContain('/j/');
  });

  it('says so when the link could not be made, and reads in Arabic', async () => {
    const x = await sharedWorld();
    w = x.w;
    const fail = vi.fn<TeamStore['invite']>().mockRejectedValue(new Error('boom'));
    setTeamStore(wrapStore(x.lead.store, { invite: fail }));
    await setLanguage('ar');
    await open(x.c);
    await openWay();
    await h.type(input(), 'dr@example.com');
    await h.click(sendBtn());
    await flush(300);
    const also = h.q('[data-testid="team-email-also-whatsapp"]') as HTMLButtonElement;
    expect(also.textContent).toBe('أرسل الرابط أيضًا عبر واتساب');
    await h.click(also);
    await flush(200);
    expect(h.q('[data-testid="team-email-also-problem"]')!.textContent).toContain('تعذّر');
  });
});
