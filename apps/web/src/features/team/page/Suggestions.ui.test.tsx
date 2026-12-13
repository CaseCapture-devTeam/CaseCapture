import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openUserDb, closeUserDb, deleteUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { SampleTeamStore, TeamSuggestError, type SharedCase, type TeamStore } from '../store';
import { flush, harness, setLanguage, wrapStore, ME } from '../testKit';
import { sharedWorld } from '../uiWorld';
import { setTeamStore } from '../useTeam';
import type { World } from '../teamHarness';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

import { SuggestColleague } from './SuggestColleague';
import { SuggestionsWaiting } from './SuggestionsWaiting';
import { suggestedLabels } from '../suggestions';

const h = harness();
let w: World | null = null;
let n = 0;
let dbId = '';
const NOUR = { id: '1a2b3c4d-0000-4000-8000-0000000000aa', name: 'Nour Hassan', specialty: 'ortho', governorate: 'cairo' };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  colleagues.searchDentists.mockReset();
  colleagues.searchDentists.mockResolvedValue([NOUR]);
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  await setLanguage('en');
});

describe('Suggest a colleague (a member, not the lead)', () => {
  let sample: SharedCase;
  let suggest: ReturnType<typeof vi.fn<(id: string, t: { userId: string } | { email: string }) => Promise<string>>>;
  beforeEach(async () => {
    useSession.setState({ online: true, status: 'signedIn' });
    dbId = `suggest-ui-${++n}`;
    await openUserDb(dbId);
    suggest = vi.fn(async () => '00000000-0000-4000-8000-000000000001');
    const base = new SampleTeamStore(ME);
    sample = await base.open('sample-1');
    setTeamStore(wrapStore(base, { suggest }));
  });
  afterEach(async () => {
    await h.unmount();
    closeUserDb();
    await deleteUserDb(dbId);
  });

  const data = (over: { role?: 'lead' | 'contributor' | 'viewer'; mine?: SharedCase['mySuggestions'] } = {}) => ({
    teamCaseId: 'sample-1',
    c: { ...sample, mySuggestions: over.mine },
    view: { viewerRole: over.role ?? 'contributor' } as never,
    leadName: 'Sara Adel',
    lang: 'en' as const,
  });
  const root = () => h.q('[data-testid="team-suggest"]');
  const dialog = () => h.q('[data-testid="team-suggest-dialog"]');
  const send = () => h.q('[data-testid="team-suggest-send"]') as HTMLButtonElement;

  it('renders nothing for the lead', async () => {
    await h.mount(<SuggestColleague data={data({ role: 'lead' })} />);
    expect(root()).toBeNull();
  });

  it('a contributor and a viewer both see the button; it opens a dialog that says the lead decides', async () => {
    for (const role of ['contributor', 'viewer'] as const) {
      await h.mount(<SuggestColleague data={data({ role })} />);
      expect(h.q('[data-testid="team-suggest-open"]')!.textContent).toBe('Suggest a colleague');
      expect(dialog()).toBeNull();
      await h.click(h.q('[data-testid="team-suggest-open"]'));
      expect(h.q('[role="dialog"]')!.textContent).toContain('Dr Sara Adel decides who joins the case.');
      expect(send().disabled).toBe(true);
      await h.unmount();
    }
  });

  it('finds a dentist by name, sends it, says so and remembers who was suggested', async () => {
    await h.mount(<SuggestColleague data={data()} />);
    await h.click(h.q('[data-testid="team-suggest-open"]'));
    await h.type(h.q('[data-testid="team-find"]'), 'nou');
    await flush(450);
    await h.click(h.q(`[data-dentist="${NOUR.id}"]`));
    expect(h.q('[data-testid="team-suggest-picked"]')!.textContent).toContain('Nour Hassan');
    expect(send().disabled).toBe(false);
    await h.click(send());
    await flush();
    expect(suggest).toHaveBeenCalledWith('sample-1', { userId: NOUR.id });
    expect(mocks.toast).toHaveBeenCalledWith('Suggestion sent to Dr Sara Adel', { tone: 'ok' });
    expect(await suggestedLabels('sample-1')).toEqual({ '00000000-0000-4000-8000-000000000001': 'Dr Nour Hassan' });
  });

  it('suggests by e-mail: a wrong address is refused on the spot, a right one is sent in lower case', async () => {
    await h.mount(<SuggestColleague data={data()} />);
    await h.click(h.q('[data-testid="team-suggest-open"]'));
    await h.click(h.btn('By e-mail'));
    await h.type(h.q('[data-testid="team-suggest-email"]'), 'not an address');
    await h.click(send());
    expect(suggest).not.toHaveBeenCalled();
    expect(h.q('[data-testid="team-suggest-invalid"]')!.textContent).toBe('That e-mail address does not look right.');
    expect(h.q('[data-testid="team-suggest-email"]')!.getAttribute('aria-invalid')).toBe('true');
    await h.type(h.q('[data-testid="team-suggest-email"]'), ' New.Dentist@Example.com ');
    await h.click(send());
    await flush();
    expect(suggest).toHaveBeenCalledWith('sample-1', { email: 'new.dentist@example.com' });
  });

  it('says why it did not go: already suggested, too many waiting (with the lead), offline (with Try again)', async () => {
    await h.mount(<SuggestColleague data={data()} />);
    await h.click(h.q('[data-testid="team-suggest-open"]'));
    await h.click(h.btn('By e-mail'));
    await h.type(h.q('[data-testid="team-suggest-email"]'), 'a@b.co');
    suggest.mockRejectedValueOnce(new TeamSuggestError('exists'));
    await h.click(send());
    await flush();
    expect(h.q('[data-testid="team-suggest-problem"]')!.textContent).toContain('This colleague is already on the case, or already suggested.');
    expect(h.q('[data-testid="team-suggest-problem"]')!.textContent).not.toContain('Try again');
    suggest.mockRejectedValueOnce(new TeamSuggestError('full'));
    await h.click(send());
    await flush();
    expect(h.q('[data-testid="team-suggest-problem"]')!.textContent).toContain('Dr Sara Adel has many suggestions waiting.');
    suggest.mockRejectedValueOnce(new TeamSuggestError('offline'));
    await h.click(send());
    await flush();
    expect(h.q('[data-testid="team-suggest-problem"]')!.textContent).toContain('You are offline.');
    // Try again sends the same suggestion once more and closes the dialog
    await h.click(h.btn('Try again'));
    await flush(400);
    expect(suggest).toHaveBeenCalledTimes(4);
    expect(h.q('[data-testid="team-suggest-problem"]')).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith('Suggestion sent to Dr Sara Adel', { tone: 'ok' });
  });

  it('lists the member\'s own recent suggestions with where each stands', async () => {
    const mine = [
      { id: 'aaaaaaaa-0000-4000-8000-000000000001', status: 'open' as const },
      { id: 'aaaaaaaa-0000-4000-8000-000000000002', status: 'approved' as const },
      { id: 'aaaaaaaa-0000-4000-8000-000000000003', status: 'declined' as const },
    ];
    const { rememberSuggested } = await import('../suggestions');
    await rememberSuggested('sample-1', mine[0]!.id, 'Dr Nour Hassan');
    await h.mount(<SuggestColleague data={data({ mine })} />);
    await flush();
    const rows = h.all('[data-suggestion-state]').map((r) => [r.getAttribute('data-suggestion-state'), r.textContent]);
    expect(rows).toEqual([
      ['open', 'Dr Nour HassanWaiting'],
      ['approved', 'A colleague you suggestedApproved'],
      ['declined', 'A colleague you suggestedDeclined'],
    ]);
  });

  it('works in Arabic', async () => {
    await setLanguage('ar');
    await h.mount(<SuggestColleague data={{ ...data(), lang: 'ar', leadName: 'سارة عادل' }} />);
    expect(h.q('[data-testid="team-suggest-open"]')!.textContent).toBe('اقتراح زميل');
    await h.click(h.q('[data-testid="team-suggest-open"]'));
    expect(h.q('[role="dialog"]')!.textContent).toContain('د. سارة عادل هو من يقرر من ينضم إلى الحالة.');
    await h.click(h.btn('بالبريد الإلكتروني'));
    await h.type(h.q('[data-testid="team-suggest-email"]'), 'x');
    await h.click(send());
    expect(h.q('[data-testid="team-suggest-invalid"]')!.textContent).toBe('يبدو أن عنوان البريد الإلكتروني غير صحيح.');
  });
});

describe("the lead's list of suggestions", () => {
  /** A lead with a colleague who suggested a dentist (by name) and an address; the page data as the lead's page holds it. */
  async function leadSees() {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], as: 'member' });
    w = world.w;
    const third = w.person('Dr. Third', 'ortho');
    await w.enroll(third);
    const sName = await world.col.store.suggest(world.teamCaseId, { userId: third.userId });
    const sMail = await world.col.store.suggest(world.teamCaseId, { email: 'newcomer@example.com' });
    // Now be the lead on their device.
    const { openUserDb: open } = await import('@/storage/db');
    await open(world.lead.dbId);
    const { signInAs } = await import('../uiWorld');
    signInAs(world.lead);
    const c = await world.lead.store.open(world.teamCaseId);
    const props = { teamCaseId: world.teamCaseId, c, isLead: true, lang: 'en' as const };
    return { ...world, third, sName, sMail, props };
  }
  const rows = () => h.all('[data-suggestion]');

  it('shows who suggests whom (a dentist with their specialty, or an address), each with Approve and Decline, and nothing for a colleague', async () => {
    const x = await leadSees();
    await h.mount(<SuggestionsWaiting data={x.props} />);
    await flush(80);
    expect(h.q('[data-testid="team-suggestions"]')).not.toBeNull();
    expect(rows().map((r) => r.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Dr Dr. Colleague suggests adding newcomer@example.com'.replace('Dr Dr.', 'Dr.')), expect.stringContaining('Dr. Colleague suggests adding Dr. Third')]),
    );
    expect(h.btn('Approve Dr. Third')).toBeDefined();
    expect(h.btn('Decline newcomer@example.com')).toBeDefined();
    expect(h.q('[data-testid="team-suggestions"]')!.textContent).toContain('2 suggestions waiting for you');
    await h.unmount();
    await h.mount(<SuggestionsWaiting data={{ ...x.props, isLead: false }} />);
    expect(h.q('[data-testid="team-suggestions"]')).toBeNull();
    await h.unmount();
    await h.mount(<SuggestionsWaiting data={{ ...x.props, c: { ...x.props.c, suggestions: [] } }} />);
    expect(h.q('[data-testid="team-suggestions"]')).toBeNull();
  });

  it('Approve opens the invite form already filled in for that dentist, and Invite approves the suggestion on the server', async () => {
    const x = await leadSees();
    await h.mount(<SuggestionsWaiting data={x.props} />);
    await flush(80);
    await h.click(h.btn('Approve Dr. Third'));
    await flush(300);
    expect(h.q('[data-testid="team-approve-note"]')!.textContent).toBe('Dr. Colleague suggested Dr. Third. Choose what they may do, then invite them.');
    expect(h.q('[data-testid="team-picked"]')!.textContent).toContain('Dr. Third');
    await h.click(h.q('[data-testid="team-add-dentist"]'));
    await flush(400);
    expect(x.w.server.suggestionsOf(x.teamCaseId).find((s) => s.id === x.sName)!.status).toBe('approved');
    expect(x.w.server.peek(x.teamCaseId)!.members.map((m) => m.userId)).not.toContain(x.third.userId);
    expect(x.w.server.notices.some((n) => n.type === 'shared_invited' && n.to === x.third.userId)).toBe(true);
    // the dialog is closed and the row is gone
    expect(h.q('[data-testid="team-approve-note"]')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('Approve on an address opens the e-mail way with the address filled in, and sending approves the suggestion', async () => {
    const x = await leadSees();
    await h.mount(<SuggestionsWaiting data={x.props} />);
    await flush(80);
    await h.click(h.btn('Approve newcomer@example.com'));
    await flush(300);
    const input = h.q('[data-testid="team-email-input"]') as HTMLInputElement;
    expect(input.value).toBe('newcomer@example.com');
    await h.click(h.q('[data-testid="team-email-send"]'));
    await flush(400);
    expect(x.w.server.suggestionsOf(x.teamCaseId).find((s) => s.id === x.sMail)!.status).toBe('approved');
    expect(x.w.server.emailInvitesOf(x.teamCaseId).map((i) => i.email)).toEqual(['newcomer@example.com']);
    expect(mocks.toast).toHaveBeenCalledWith('Invitation sent to newcomer@example.com. They get an e-mail with your name.', { tone: 'ok' });
  });

  it('Decline closes the suggestion on the server and takes the row away', async () => {
    const x = await leadSees();
    await h.mount(<SuggestionsWaiting data={x.props} />);
    await flush(80);
    await h.click(h.btn('Decline Dr. Third'));
    await flush(100);
    expect(x.w.server.suggestionsOf(x.teamCaseId).find((s) => s.id === x.sName)!.status).toBe('declined');
    expect(rows()).toHaveLength(1);
    expect(mocks.toast).toHaveBeenCalledWith('Suggestion declined', { tone: 'ok' });
  });

  it('a decline that fails says so and keeps the row', async () => {
    const x = await leadSees();
    setTeamStore(wrapStore(x.lead.store, { declineSuggestion: async () => Promise.reject(new Error('x')) }) as TeamStore);
    await h.mount(<SuggestionsWaiting data={x.props} />);
    await flush(80);
    await h.click(h.btn('Decline Dr. Third'));
    await flush(100);
    expect(rows()).toHaveLength(2);
    expect(mocks.toast).toHaveBeenCalledWith('The suggestion could not be declined. Try again.', { tone: 'error' });
  });

  it('reads well in Arabic', async () => {
    const x = await leadSees();
    await setLanguage('ar');
    await h.mount(<SuggestionsWaiting data={{ ...x.props, lang: 'ar' }} />);
    await flush(80);
    expect(h.q('[data-testid="team-suggestions"]')!.textContent).toContain('زملاء مقترحون لهذه الحالة');
    expect(h.q('[data-testid="team-suggestions"]')!.textContent).toContain('اقتراحان بانتظارك');
    expect(h.btn('رفض newcomer@example.com')).toBeDefined();
  });
});
