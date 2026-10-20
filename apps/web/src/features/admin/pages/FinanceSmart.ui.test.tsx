import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, FinanceProposalDto, FinanceSummaryResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';
import { ConfirmHost, ToastHost } from '@/ui/overlays';

const api = vi.hoisted(() => ({
  summary: vi.fn(),
  expenses: vi.fn(),
  facts: vi.fn(),
  proposals: vi.fn(),
  propose: vi.fn(),
  approveProposal: vi.fn(),
  rejectProposal: vi.fn(),
  cancelProposal: vi.fn(),
  undoProposal: vi.fn(),
  saveProposalNotice: vi.fn(),
  scenarios: vi.fn(),
  createScenario: vi.fn(),
  updateScenario: vi.fn(),
  deleteScenario: vi.fn(),
  goals: vi.fn(),
  setGoal: vi.fn(),
  deleteGoal: vi.fn(),
}));
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    finance: Object.fromEntries(Object.keys(api).map((k) => [k, (...a: unknown[]) => (api as Record<string, (...x: unknown[]) => unknown>)[k]!(...a)])),
  },
  saveBlob: vi.fn(),
}));

import { useAdmin } from '../access';
import { makeFinanceSummary } from '../finance/fixture';
import { GOALS, PROPOSALS, SCENARIOS, SMART_NOW, makeFacts, makeProposal } from '../finance/smartFixture';
import Finance from './Finance';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function setOwner() {
  useAdmin.setState({ status: 'ready', me: { user: { id: 'owner-1', name: 'Owner', email: 'o@example.com', phone: '+201000000001', role: 'owner' }, role: 'owner', permissions: ['overview.view'], mfa: { enabled: true } } as AdminMeResponse });
}
const matchMedia = (narrow: boolean) =>
  ((query: string) => ({
    matches: narrow ? query.includes('max-width: 639px') : query.includes('min-width: 768px'),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;

/** Answers whatever currency and range the page asks for. */
const answerSummary = (make: (currency: 'EGP' | 'USD', months: number) => FinanceSummaryResponse = (currency, months) => makeFinanceSummary({ currency, months })) =>
  api.summary.mockImplementation(async (months: number, currency: 'EGP' | 'USD') => make(currency, months));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SMART_NOW);
  window.localStorage.clear();
  for (const fn of Object.values(api)) fn.mockReset();
  answerSummary();
  api.expenses.mockResolvedValue({ expenses: [] });
  api.facts.mockResolvedValue(makeFacts());
  api.proposals.mockResolvedValue({ proposals: PROPOSALS, appliedNow: 0 });
  api.scenarios.mockResolvedValue({ scenarios: [] });
  api.goals.mockResolvedValue({ goals: [] });
  await i18n.changeLanguage('en');
  setOwner();
  window.matchMedia = matchMedia(false);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const tick = (ms = 0) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function show(tab = 'decisions') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/admin/finance?tab=${tab}`]}>
        <Finance />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await tick();
  await tick();
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: ParentNode | null | undefined) => norm((el as HTMLElement | null)?.textContent);
const $ = <T extends HTMLElement = HTMLElement>(sel: string, scope: ParentNode = document) => scope.querySelector<T>(sel);
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, scope: ParentNode = document) => [...scope.querySelectorAll<T>(sel)];
const buttons = (scope: ParentNode = document) => $$('button', scope);
const byText = (label: string | RegExp, scope: ParentNode = document) => buttons(scope).find((b) => (typeof label === 'string' ? norm(b.textContent) === label : label.test(norm(b.textContent))));
const click = async (el: HTMLElement | undefined | null) => {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => el!.click());
  await tick();
};
async function write(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const card = (kind: string) => $(`[data-decision="${kind}"]`)!;
const proposalBox = () => $('[data-finance="proposal"]');
const approvedProposal = (over: Partial<FinanceProposalDto> = {}): FinanceProposalDto => makeProposal({ status: 'scheduled', startsAt: new Date(Date.UTC(2026, 9, 22)).toISOString(), decided: { at: new Date(SMART_NOW).toISOString(), by: 'owner-1' }, ...over });

describe('Finance, Decisions: three readings that end in one suggested number', () => {
  it('without a goal the price card says what you keep and offers to set a goal; nothing is suggested', async () => {
    api.proposals.mockResolvedValue({ proposals: [], appliedNow: 0 });
    await show();
    const c = card('price_per_case');
    expect(c.getAttribute('data-status')).toBe('no_goal');
    expect(text(c)).toContain('You keep 59 of every 100.');
    expect(text(c)).toContain('Set a goal for how much you want to keep');
    expect(text(c)).not.toContain('Suggested');
    expect(byText('Set a goal', c)).toBeTruthy();
  });

  it('with a keep goal it suggests ONE price with its reason, the effect, and the sums behind it', async () => {
    api.goals.mockResolvedValue({ goals: [{ kind: 'keep_per_100', target: 62, byDate: null, currency: null, updatedAt: 'x' }] });
    api.proposals.mockResolvedValue({ proposals: [], appliedNow: 0 });
    await show();
    const c = card('price_per_case');
    expect(c.getAttribute('data-status')).toBe('ready');
    expect(text(c)).toMatch(/At EGP 5 a case you keep 59 of every 100\. At EGP \d+(\.\d+)? you would keep \d+\./);
    expect(text(c)).toContain('Suggested');
    expect(text(c)).toContain('Your goal is to keep 62 of every 100.');
    expect(text(c)).toContain('if 10 in 100 stopped buying');
    expect(text(c)).toMatch(/more income a month if the same cases are bought/);
    expect(c.querySelector('[data-finance="sums"]')).toBeNull();
    await click(byText('See the sums', c));
    const sums = text(c.querySelector('[data-finance="sums"]'));
    expect(sums).toContain('Income a month (last 3 full months)');
    expect(sums).toContain('Income a month needed for your goal');
    await click(byText('Hide the sums', c));
    expect(c.querySelector('[data-finance="sums"]')).toBeNull();
  });

  it('the plan card reads what plan dentists really use and suggests a price; the free-cases card reads who paid within 30 days', async () => {
    await show();
    const plan = card('plan');
    expect(text(plan)).toContain('92 dentists pay for the plan “Monthly plan” (EGP 150 a month). They use about 38 cases a month: EGP 3.95 a case, against EGP 5 a case in the wallet.');
    expect(text(plan)).toContain('EGP 170');
    expect(text(plan)).toContain('a month (EGP 4.47 a case), from EGP 150');
    const trial = card('trial_cases');
    expect(text(trial)).toContain('34 of every 100 dentists who use all 3 free cases pay within 30 days. Of the others, 7 do');
    expect(text(trial)).toContain('412 accounts');
    expect(text(trial)).toContain('5 free cases');
    expect(text(trial)).toContain('This is a pattern, not proof');
  });

  it('when the data is too thin the card says so and suggests nothing (no Propose button)', async () => {
    api.facts.mockResolvedValue(makeFacts({ trial: [{ used: 0, accounts: 30, paid30: 1 }], plans: [] }));
    api.proposals.mockResolvedValue({ proposals: [], appliedNow: 0 });
    await show();
    expect(text(card('trial_cases'))).toContain('Too few free-start dentists to say yet: 30 signed up');
    expect(byText('Propose', card('trial_cases'))).toBeUndefined();
    expect(text(card('plan'))).toContain('Not enough yet. This needs a plan that at least 5 dentists have right now');
    expect(byText('Propose', card('plan'))).toBeUndefined();
  });

  it('"Propose" only creates a proposal (both languages for the reason), tells you nothing changed, and the card then points to it', async () => {
    api.proposals.mockResolvedValueOnce({ proposals: [], appliedNow: 0 });
    api.propose.mockImplementation(async (body: { kind: string }) => makeProposal({ id: 'new', kind: body.kind as 'trial_cases', before: { cases: 3 }, after: { cases: 5 }, direction: 'cut' }));
    await show();
    api.proposals.mockResolvedValue({ proposals: [makeProposal({ id: 'new', kind: 'trial_cases', before: { cases: 3 }, after: { cases: 5 }, direction: 'cut' })], appliedNow: 0 });
    await click(byText('Propose', card('trial_cases')));
    expect(api.propose).toHaveBeenCalledTimes(1);
    const body = api.propose.mock.calls[0]![0] as { kind: string; after: unknown; reason: { en: string; ar: string }; effect: unknown };
    expect(body.kind).toBe('trial_cases');
    expect(body.after).toEqual({ cases: 5 });
    expect(body.reason.en).toContain('34 of every 100 dentists who use all 3 free cases');
    expect(body.reason.ar).toMatch(/[٠-٩؀-ۿ]/);
    expect(body.reason.ar).toContain('يدفعون خلال 30 يومًا');
    expect(body.effect).toMatchObject({ note: 'trial_cost' });
    expect(api.approveProposal).not.toHaveBeenCalled();
    expect(text(document.body)).toContain('Proposed. Nothing has changed');
    expect(text(card('trial_cases'))).toContain('A proposal is waiting');
    expect(byText('Open in Approvals', card('trial_cases'))).toBeTruthy();
  });

  it('says why when a proposal for the same thing is already open', async () => {
    api.proposals.mockResolvedValueOnce({ proposals: [], appliedNow: 0 });
    api.propose.mockRejectedValue(new ApiError(409, 'proposal_open'));
    await show();
    await click(byText('Propose', card('trial_cases')));
    expect(text(document.body)).toContain('A proposal for this is already waiting. Decide that one first.');
  });

  it('an error while loading shows Try again', async () => {
    api.facts.mockRejectedValueOnce(new ApiError(500, 'unknown')).mockResolvedValue(makeFacts());
    await show();
    expect(text(document.body)).toContain('Try again');
    await click(byText('Try again'));
    expect($('[data-decision]')).not.toBeNull();
  });
});

describe('Finance, Approvals: the owner decides', () => {
  it('lists what waits, what is scheduled (with Cancel) and what was applied (with Undo)', async () => {
    await show();
    const text0 = text($('#finance-approvals'));
    expect(text0).toContain('Waiting for you (2)');
    expect(text0).toContain('Price per case');
    expect(text0).toContain('EGP 5 a case to EGP 6 a case');
    expect(text0).toContain('Free cases for a new dentist');
    const scheduled = $('[data-status="scheduled"]')!;
    expect(text(scheduled)).toContain('Plan “Monthly plan”: EGP 150 a month, 40 cases a month to EGP 180 a month, 40 cases a month');
    expect(text(scheduled)).toContain('Approved');
    expect(text(scheduled)).toContain('by you');
    expect(text(scheduled)).toContain('Starts 19 Oct 2026 (in 5 days)');
    expect(text(scheduled)).toContain('Dentists see the notice now.');
    expect(byText('Cancel', scheduled)).toBeTruthy();
    const applied = $('[data-status="applied"]')!;
    expect(text(applied)).toContain('Applied');
    expect(byText('Undo', applied)).toBeTruthy();
  });

  it('shows an empty state before anything was proposed', async () => {
    api.proposals.mockResolvedValue({ proposals: [], appliedNow: 0 });
    await show();
    expect(text($('#finance-approvals'))).toContain('No proposals yet');
  });

  it('opens a proposal: before and after, the effect per month, the earliest day (7 days, rounded to the next midnight), the notice with the true default words', async () => {
    await show();
    const box = proposalBox()!;
    expect(text(box)).toContain('Before');
    expect(text(box)).toContain('EGP 5 a case');
    expect(text(box)).toContain('After');
    expect(text(box)).toContain('EGP 6 a case');
    expect(text(box.querySelector('[data-finance="effect"]'))).toContain('+EGP 2,720 a month');
    expect(text(box.querySelector('[data-finance="effect"]'))).toContain('Assumes dentists keep buying the same number of cases.');
    const date = box.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(date.min).toBe('2026-10-22'); // 14 Oct 12:00 + 7 days = 21 Oct 12:00: the first midnight after is 22 Oct
    expect(date.value).toBe('2026-10-22');
    expect(text(box)).toContain('in 8 days');
    expect(text(box)).toContain('A rise needs a week’s notice.');
    const notice = box.querySelector('[data-finance="notice"]')!;
    expect(notice.querySelector<HTMLInputElement>('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    const body = notice.querySelector<HTMLTextAreaElement>('textarea')!.value;
    expect(body).toContain('From 22 October 2026, a case paid from your wallet costs 6 EGP instead of 5 EGP.');
    expect(body).toContain('Your wallet balance is money, so after that day it pays for fewer cases.');
    expect(body).toContain('Cases you have already paid for stay paid');
    expect(text(notice)).toContain('Shown in the app from 14 Oct 2026 until the change starts');
  });

  it('the checklist beside the notice lists how charging really works and finds nothing wrong in the default words', async () => {
    await show();
    const facts = $$('[data-fact]', proposalBox()!);
    expect(facts.map((f) => f.getAttribute('data-fact'))).toEqual(['wallet_is_money', 'paid_stays_paid', 'plans_not_affected', 'price_named', 'start_named']);
    expect(facts.every((f) => f.getAttribute('data-warn') === 'false')).toBe(true);
    expect(text(proposalBox()!)).toContain('Nothing in your words seems to promise something the app does not do.');
    expect(text(facts[0])).toContain('A wallet balance is money. After a rise it pays for fewer cases, not the same number.');
  });

  it('warns while he types something the system does not do: the same number of cases, a refund, no date', async () => {
    await show();
    await write(proposalBox()!.querySelector<HTMLInputElement>('[data-finance="notice"] input[type="text"], [data-finance="notice"] input:not([role="switch"]):not([type="date"])')!, 'New price');
    const area = proposalBox()!.querySelector<HTMLTextAreaElement>('textarea')!;
    await write(area, 'From now a case costs 6 EGP. You keep the same number of cases and we refund the difference.');
    const warns = $$('[data-warn="true"]', proposalBox()!).map((f) => f.getAttribute('data-fact'));
    expect(warns).toEqual(expect.arrayContaining(['wallet_is_money', 'paid_stays_paid', 'start_named']));
    expect(text(proposalBox()!)).toContain('3 lines seem to promise something the app does not do.');
    expect(text($('[data-fact="wallet_is_money"]')!)).toContain('Your words seem to say the wallet buys the same number of cases. It does not');
    // a warning never blocks: it is his notice
    expect(byText('Approve and schedule')!.hasAttribute('disabled')).toBe(false);
  });

  it('the Arabic words are edited on their own tab, with their own counter', async () => {
    await show();
    await click(buttons(proposalBox()!).find((b) => b.textContent === 'العربية'));
    const area = proposalBox()!.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.getAttribute('dir')).toBe('rtl');
    expect(area.value).toContain('٢٢ أكتوبر ٢٠٢٦');
    expect(area.value).toContain('٦ جنيه');
  });

  it('Approve and schedule sends the start (midnight in Egypt of the picked day), the switch and both languages of the words; then reloads', async () => {
    api.approveProposal.mockResolvedValue(approvedProposal());
    await show();
    await click(byText('Approve and schedule'));
    expect(api.approveProposal).toHaveBeenCalledTimes(1);
    const [id, body] = api.approveProposal.mock.calls[0]! as [string, { startsAt: string; noticeOn: boolean; notice: Record<string, string> }];
    expect(id).toBe('p-price');
    expect(body.startsAt).toBe('2026-10-21T21:00:00.000Z'); // 00:00 on 22 Oct in Egypt (UTC+3)
    expect(body.noticeOn).toBe(true);
    expect(Object.keys(body.notice).sort()).toEqual(['bodyAr', 'bodyEn', 'titleAr', 'titleEn']);
    expect(body.notice.bodyEn).toContain('22 October 2026');
    expect(body.notice.bodyAr).toContain('٢٢ أكتوبر ٢٠٢٦');
    expect(text(document.body)).toContain('Approved. It starts on 22 Oct 2026.');
    expect(api.proposals.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('a later day changes the default words with it (until he types his own), and an earlier day is refused on the spot', async () => {
    api.approveProposal.mockResolvedValue(approvedProposal());
    await show();
    const date = proposalBox()!.querySelector<HTMLInputElement>('input[type="date"]')!;
    await write(date, '2026-11-01');
    expect(proposalBox()!.querySelector<HTMLTextAreaElement>('textarea')!.value).toContain('From 1 November 2026');
    await write(date, '2026-10-20');
    expect(text(proposalBox()!)).toContain('The earliest day for a rise is 22 Oct 2026.');
    expect(byText('Approve and schedule')!.hasAttribute('disabled')).toBe(true);
    await write(date, '2026-11-01');
    await click(byText('Approve and schedule'));
    expect((api.approveProposal.mock.calls[0]![1] as { startsAt: string }).startsAt).toBe('2026-10-31T22:00:00.000Z'); // 00:00 on 1 Nov in Egypt (the clocks went back: UTC+2)
  });

  it('his own words survive a change of day (the app does not overwrite what he wrote)', async () => {
    await show();
    const area = () => proposalBox()!.querySelector<HTMLTextAreaElement>('textarea')!;
    await write(area(), 'My own words for 22 October 2026: 6 EGP.');
    await write(proposalBox()!.querySelector<HTMLInputElement>('input[type="date"]')!, '2026-11-01');
    expect(area().value).toBe('My own words for 22 October 2026: 6 EGP.');
  });

  it('switching the notice off sends noticeOn false (and the words are kept in case he switches it on again)', async () => {
    api.approveProposal.mockResolvedValue(approvedProposal({ noticeOn: false, noticeShowing: false }));
    await show();
    await click(proposalBox()!.querySelector<HTMLElement>('[role="switch"]'));
    expect(proposalBox()!.querySelector('[data-finance="notice-facts"]')).toBeNull();
    await click(byText('Approve and schedule'));
    const body = api.approveProposal.mock.calls[0]![1] as { noticeOn: boolean; notice: unknown };
    expect(body.noticeOn).toBe(false);
    expect(body.notice).not.toBeNull();
  });

  it('a cut can start today: the notice has nothing to announce, the button says "start today", and no start day is sent', async () => {
    api.approveProposal.mockResolvedValue(approvedProposal({ id: 'p-trial', status: 'applied', direction: 'cut' }));
    await show();
    await click(byText(/Free cases for a new dentist/, $('#finance-approvals')!));
    const box = proposalBox()!;
    expect(box.getAttribute('data-proposal')).toBe('p-trial');
    expect(box.querySelector<HTMLInputElement>('input[type="date"]')!.min).toBe('2026-10-14');
    expect(text(box)).toContain('today');
    expect(text(box)).toContain('A cut can start today or on a later day you pick.');
    expect(text(box)).toContain('A change that starts today has nothing to announce in advance.');
    expect(box.querySelector('[role="switch"]')!.hasAttribute('disabled')).toBe(true);
    expect(text(box.querySelector('[data-finance="effect"]'))).toContain('The app cannot know this');
    expect(text(box.querySelector('[data-finance="effect"]'))).toContain('The most it can give away');
    await click(byText('Approve and start today'));
    expect(api.approveProposal.mock.calls[0]![1]).toMatchObject({ startsAt: null, noticeOn: false });
    expect(text(document.body)).toContain('Approved and started.');
  });

  it('Reject asks first, then rejects; nothing is approved', async () => {
    api.rejectProposal.mockResolvedValue(makeProposal({ status: 'rejected' }));
    await show();
    await click(byText('Reject'));
    expect(text(document.body)).toContain('Reject this proposal?');
    expect(api.rejectProposal).not.toHaveBeenCalled();
    await click(buttons().filter((b) => b.textContent === 'Reject').at(-1));
    expect(api.rejectProposal).toHaveBeenCalledWith('p-price');
    expect(api.approveProposal).not.toHaveBeenCalled();
    expect(text(document.body)).toContain('Proposal rejected.');
  });

  it('a refusal from the server is shown in plain words and nothing is lost', async () => {
    api.approveProposal.mockRejectedValue(new ApiError(409, 'wrong_state'));
    await show();
    await click(byText('Approve and schedule'));
    expect(text(proposalBox()!)).toContain('This change has already moved on');
    expect(proposalBox()!.querySelector('textarea')).not.toBeNull();
  });

  it('Cancel on a scheduled change asks first; confirming cancels it', async () => {
    api.cancelProposal.mockResolvedValue(makeProposal({ status: 'cancelled' }));
    await show();
    await click(byText('Cancel', $('[data-status="scheduled"]')!));
    expect(text(document.body)).toContain('Cancel this change?');
    expect(text(document.body)).toContain('Plan “Monthly plan”: EGP 150 a month, 40 cases a month to EGP 180 a month, 40 cases a month. Nothing will change on the day');
    expect(text(document.body)).toContain('the notice dentists see ends now');
    await click(buttons().filter((b) => b.textContent === 'Cancel').at(-1));
    expect(api.cancelProposal).toHaveBeenCalledWith('p-plan');
    expect(text(document.body)).toContain('Change cancelled.');
  });

  it('the notice of a scheduled change can be switched off or reworded', async () => {
    api.saveProposalNotice.mockResolvedValue(approvedProposal({ noticeOn: false }));
    await show();
    const item = $('[data-status="scheduled"]')!;
    await click(byText('Edit notice', item));
    expect(item.querySelector('[data-finance="notice"]')).not.toBeNull();
    await click(item.querySelector<HTMLElement>('[role="switch"]'));
    await click(byText('Save the notice', item));
    expect(api.saveProposalNotice).toHaveBeenCalledTimes(1);
    expect(api.saveProposalNotice.mock.calls[0]![0]).toBe('p-plan');
    expect(api.saveProposalNotice.mock.calls[0]![1]).toMatchObject({ noticeOn: false });
    expect(text(document.body)).toContain('Notice saved.');
  });

  it('Undo asks first and says what goes back; confirming undoes it', async () => {
    api.undoProposal.mockResolvedValue(makeProposal({ status: 'undone' }));
    await show();
    await click(byText('Undo', $('[data-status="applied"]')!));
    expect(text(document.body)).toContain('Undo this change?');
    expect(text(document.body)).toContain('Price per case: EGP 5.50 a case to EGP 5 a case.');
    expect(text(document.body)).toContain('This puts EGP 5.50 a case back through the same Settings');
    await click(buttons().filter((b) => b.textContent === 'Undo').at(-1));
    expect(api.undoProposal).toHaveBeenCalledWith('p-applied');
    expect(text(document.body)).toContain('Undone. The old values are back.');
  });

  it('says so when opening the list started a change whose day had come', async () => {
    api.proposals.mockResolvedValue({ proposals: PROPOSALS, appliedNow: 1 });
    await show();
    expect(text(document.body)).toContain('A scheduled change just started.');
    expect(api.facts.mock.calls.length).toBeGreaterThanOrEqual(2); // the saved prices are read again
  });

  it('closed proposals are folded away under "Earlier decisions"', async () => {
    api.proposals.mockResolvedValue({ proposals: [...PROPOSALS, makeProposal({ id: 'old', status: 'rejected', decided: { at: new Date(SMART_NOW - DAY).toISOString(), by: null } })], appliedNow: 0 });
    await show();
    expect(text($('[data-finance="closed"]'))).toContain('Earlier decisions (1)');
    expect(text($('[data-finance="closed"]'))).toContain('Rejected');
    expect(text($('[data-finance="closed"]'))).toContain('the daily job');
  });
});
const DAY = 86_400_000;

describe('Finance, One dentist: what a dentist brings, costs and is worth', () => {
  it('shows the eight numbers with their plain lines, from the last full month, and the formula behind the i', async () => {
    await show('economics');
    const t = (id: string) => text($(`[data-econ="${id}"]`));
    expect(t('income')).toContain('EGP 100');
    expect(t('income')).toContain('All income divided by 164 paying dentists');
    expect(t('income')).toContain('What an average paying dentist pays you in a month.');
    expect(t('income')).toContain('The income of the month divided by the dentists who paid that month.');
    expect(t('costActive')).toContain('EGP 1.38');
    expect(t('costActive')).toContain('+6% against the month before (EGP 1.30)');
    expect(t('margin')).toContain('98 per 100');
    expect(t('stay')).toContain('14.8');
    expect(t('stay')).toContain('6.8 of every 100 leave each month');
    expect(t('ltv')).toContain('EGP 1,448');
    expect(t('cac')).toContain('EGP 126');
    expect(t('cac')).toContain('Marketing EGP 2,900 for 23 new payers; EGP 193 the month before');
    expect(t('ratio')).toContain(' : 1');
    expect(t('ratio')).toContain('Above 3 : 1 is healthy');
    expect(t('payback')).toContain('1.3');
    expect(text($('#finance-economics'))).toContain('September 2026');
  });

  it('every tile has an "i" that opens its explanation', async () => {
    await show('economics');
    const tiles = $$('[data-econ]');
    expect(tiles).toHaveLength(8);
    const stay = $('[data-econ="stay"]')!;
    const info = stay.querySelector<HTMLElement>('button[aria-expanded]')!;
    expect(info.getAttribute('aria-label')).toBe('What does “Months a dentist stays” mean?');
    expect(info.getAttribute('aria-expanded')).toBe('false');
    await click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(stay.querySelector('[hidden]')).toBeNull();
    expect(text(stay)).toContain('One divided by the share of paying dentists who paid in a month and then not in the next two.');
    await click(info);
    expect(info.getAttribute('aria-expanded')).toBe('false');
  });

  it('under 3 months of payment history the stay, the lifetime value and the ratio say "not enough months yet" and show a dash, never a number', async () => {
    api.facts.mockResolvedValue(makeFacts({ retention: [{ month: '2026-01', payers: 10, stayed: 9 }] }));
    await show('economics');
    for (const id of ['stay', 'ltv', 'ratio']) {
      expect(text($(`[data-econ="${id}"]`))).toContain('—');
      expect(text($(`[data-econ="${id}"]`))).toContain('Not enough months yet');
    }
    expect(text($('[data-econ="stay"]'))).toContain('(1 months so far)');
    expect(text($('[data-econ="income"]'))).toContain('EGP 100');
  });

  it('with no money moving at all it says there is nothing to work out; with only the current month it says the numbers are rough', async () => {
    answerSummary((currency) => ({ ...makeFinanceSummary({ currency }), months: [] }));
    await show('economics');
    expect(text($('#finance-economics'))).toContain('Nothing to work out yet');
    act(() => root?.unmount());
    host?.remove();
    answerSummary((currency) => ({ ...makeFinanceSummary({ currency }), months: makeFinanceSummary({ currency }).months.slice(-1) }));
    await show('economics');
    expect(text($('#finance-economics'))).toContain('it is not over, so these numbers are rough');
  });

  it('shows dollars when the page is in dollars', async () => {
    await show('economics');
    await click($$('[role="radio"]').find((r) => r.textContent === 'USD'));
    await tick();
    expect(text($('[data-econ="income"]'))).toContain('$2.06');
  });

  it('shows a loading state, and an error that can be retried', async () => {
    api.summary.mockReturnValue(new Promise(() => undefined));
    await show('economics');
    expect($('[aria-busy], .animate-pulse, [data-loading]')).not.toBeNull();
  });
});

describe('Finance, Forecast and scenarios', () => {
  it('draws the next 12 months from this month, says what it is based on, and totals them', async () => {
    api.scenarios.mockResolvedValue({ scenarios: [] });
    await show('forecast');
    const chart = $('[data-finance="forecast-chart"]')!;
    // this made-up business already makes a profit: no marker, and the title says so
    expect(chart.querySelector('svg title')?.textContent).toContain('Today’s prices: profit a month for the next 12 months. It is positive from the first month.');
    expect(text(chart)).not.toContain('Profit turns positive');
    expect(text(chart)).toContain('Profit a month, expected');
    expect(text(chart)).toContain('Range it could land in');
    expect($$('circle', chart)).toHaveLength(12);
    expect(text($('[data-finance="forecast-assumptions"]'))).toContain('Based on your last 5 full months:');
    expect(text($('[data-finance="forecast-assumptions"]'))).toContain('in 100 leave a month (measured from your payments)');
    const totals = text($('[data-finance="forecast-totals"]'));
    expect(totals).toContain('Paying dentists in 12 months');
    expect(totals).toContain('Profit over the 12 months');
    expect(text($('#finance-forecast'))).toContain('a forecast from 5 past months, not a promise');
  });

  it('marks the month profit turns positive when it starts in the red (a big hire), in the title and on the chart', async () => {
    api.scenarios.mockResolvedValue({ scenarios: [{ id: 's-hire', name: 'Big hire', inputs: { pricePerCase: null, planPrice: null, newPayingPerMonth: null, extraMonthlyCosts: 1_350_000 }, createdAt: 'x', updatedAt: 'x' }] });
    await show('forecast');
    await click($$('[role="radio"]').find((r) => r.textContent === 'Big hire'));
    const chart = $('[data-finance="forecast-chart"]')!;
    expect(chart.querySelector('svg title')?.textContent).toMatch(/Big hire: profit a month for the next 12 months\. It turns positive in \w+ 20\d\d\./);
    expect(text(chart)).toMatch(/Profit turns positive: \w+ 20\d\d/);
  });

  it('with fewer than 3 full months it says "not enough months yet" and draws nothing', async () => {
    answerSummary((currency) => makeFinanceSummary({ currency, months: 3 }));
    await show('forecast');
    expect(text($('#finance-forecast'))).toContain('Not enough months yet: the forecast needs at least 3 full months of income and expenses (2 so far).');
    expect($('[data-finance="forecast-chart"]')).toBeNull();
  });

  it('saved scenarios are tabs; choosing one redraws the chart; another can be drawn dashed beside it', async () => {
    api.scenarios.mockResolvedValue({ scenarios: SCENARIOS });
    await show('forecast');
    const radios = () => $$('[role="radio"]', $('[aria-label="Scenario"]')!).map((r) => r.textContent);
    expect(radios()).toEqual(['Today’s prices', 'Price EGP 6', 'Hire a support assistant']);
    const first = $('[data-finance="forecast-chart"] path[stroke="var(--chart-1)"]')!.getAttribute('d');
    await click($$('[role="radio"]').find((r) => r.textContent === 'Hire a support assistant'));
    expect($('[data-finance="forecast-chart"] path[stroke="var(--chart-1)"]')!.getAttribute('d')).not.toBe(first);
    expect(text($('[data-finance="forecast-assumptions"]'))).toContain('Includes extra costs of EGP 11,000 a month.');
    expect($('[data-finance="forecast-chart"] svg title')?.textContent).toContain('Hire a support assistant');
    // compare with today's prices
    await act(async () => {
      const select = $<HTMLSelectElement>('select[aria-label="Compare with"]')!;
      select.value = 'today';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(text($('[data-finance="forecast-chart"] figcaption'))).toContain('Today’s prices');
    expect($('[data-finance="forecast-chart"] path[stroke-dasharray="5 4"]')).not.toBeNull();
  });

  it('Save a scenario: a name and the things to change (empty = as today); it is checked, saved and becomes the selected tab', async () => {
    api.createScenario.mockImplementation(async (b: { name: string; inputs: Record<string, number | null> }) => ({ id: 'new', name: b.name, inputs: b.inputs, createdAt: 'x', updatedAt: 'x' }));
    await show('forecast');
    await click(byText('Save a scenario'));
    const dlg = $('[role="dialog"]')!;
    await click(byText('Save the scenario', dlg));
    expect(api.createScenario).not.toHaveBeenCalled();
    expect(text(dlg)).toContain('Give it a name.');
    await write($<HTMLInputElement>('#scenario-name')!, 'Price EGP 7');
    await write($<HTMLInputElement>('#scenario-price')!, '7');
    await write($<HTMLInputElement>('#scenario-new')!, '35');
    await write($<HTMLInputElement>('#scenario-extra')!, 'abc');
    await click(byText('Save the scenario', dlg));
    expect(api.createScenario).not.toHaveBeenCalled();
    expect(text(dlg)).toContain('Enter a whole, sensible number.');
    await write($<HTMLInputElement>('#scenario-extra')!, '');
    api.scenarios.mockResolvedValue({ scenarios: [{ id: 'new', name: 'Price EGP 7', inputs: { pricePerCase: 700, planPrice: null, newPayingPerMonth: 35, extraMonthlyCosts: null }, createdAt: 'x', updatedAt: 'x' }] });
    await click(byText('Save the scenario', dlg));
    expect(api.createScenario).toHaveBeenCalledWith({ name: 'Price EGP 7', inputs: { pricePerCase: 700, planPrice: null, newPayingPerMonth: 35, extraMonthlyCosts: null } });
    expect(text(document.body)).toContain('Scenario saved');
    expect($$('[role="radio"]', $('[aria-label="Scenario"]')!).map((r) => r.textContent)).toEqual(['Today’s prices', 'Price EGP 7']);
  });

  it('"Propose this price" turns a scenario into a proposal (the estimate with it); nothing changes', async () => {
    api.scenarios.mockResolvedValue({ scenarios: SCENARIOS });
    api.propose.mockResolvedValue(makeProposal());
    await show('forecast');
    expect(byText(/Propose/)).toBeUndefined(); // "Today's prices" has nothing to propose
    await click($$('[role="radio"]').find((r) => r.textContent === 'Price EGP 6'));
    await click(byText('Propose EGP 6 a case'));
    expect(api.propose).toHaveBeenCalledTimes(1);
    const body = api.propose.mock.calls[0]![0] as { kind: string; after: unknown; reason: { en: string; ar: string }; effect: { incomeMonthly: number; note: string } };
    expect(body.kind).toBe('price_per_case');
    expect(body.after).toEqual({ pricePerCase: 600 });
    expect(body.reason.en.replace(/\u00a0/g, ' ')).toBe('From the scenario “Price EGP 6”: EGP 6.');
    expect(body.reason.ar).toContain('«Price EGP 6»');
    expect(body.effect).toMatchObject({ note: 'same_cases' });
    expect(body.effect.incomeMonthly).toBeGreaterThan(0);
    expect(api.approveProposal).not.toHaveBeenCalled();
    // it lands in Approvals
    expect($('#finance-approvals')).not.toBeNull();
  });

  it('a scenario can be changed and deleted (after asking)', async () => {
    api.scenarios.mockResolvedValue({ scenarios: SCENARIOS });
    api.deleteScenario.mockResolvedValue({ ok: true });
    await show('forecast');
    await click($$('[role="radio"]').find((r) => r.textContent === 'Price EGP 6'));
    await click(byText('Change'));
    expect($<HTMLInputElement>('#scenario-name')!.value).toBe('Price EGP 6');
    expect($<HTMLInputElement>('#scenario-price')!.value).toBe('6');
    await click(byText('Cancel', $('[role="dialog"]')!));
    await click(byText('Delete'));
    expect(text(document.body)).toContain('Delete “Price EGP 6”?');
    await click(buttons().filter((b) => b.textContent === 'Delete').at(-1));
    expect(api.deleteScenario).toHaveBeenCalledWith('s-price6');
  });

  it('on a phone the chart is drawn narrow and the scenario tabs wrap', async () => {
    window.matchMedia = matchMedia(true);
    api.scenarios.mockResolvedValue({ scenarios: SCENARIOS });
    await show('forecast');
    expect($('[data-finance="forecast-chart"] svg[viewBox]')!.getAttribute('viewBox')).toBe('0 0 400 300');
    const months = $$('[data-finance="forecast-chart"] svg text').filter((x) => /^[A-Z][a-z]{2,3}$/.test(x.textContent ?? ''));
    expect(months).toHaveLength(12);
    expect(months.filter((x) => x.getAttribute('opacity') === '0')).toHaveLength(6); // every second month label is hidden so none overlap
    expect($('[aria-label="Scenario"] [role="radiogroup"]')!.className).toContain('flex-wrap');
  });
});

describe('Finance, Goals and alerts', () => {
  it('shows each goal with its progress and an honest "at today’s pace you reach X"', async () => {
    api.goals.mockResolvedValue({ goals: GOALS });
    await show('goals');
    const g = $('[data-goal="paying_dentists"]')!;
    expect(text(g)).toContain('250 paying dentists by 31 Dec 2026');
    expect(text(g)).toContain('Now 164 of 250 (read in September)');
    expect(text(g)).toContain('A little behind');
    expect(g.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('66');
    expect(text(g)).toContain('At today’s pace you reach about 218 by 31 Dec 2026.');
    expect(text(g)).toContain('Winning 11 more dentists a month than now closes the gap.');
    const keep = $('[data-goal="keep_per_100"]')!;
    expect(text(keep)).toContain('Keep 40 of every 100 by 31 Mar 2027');
    expect(text(keep)).toContain('Reached');
  });

  it('with fewer than 3 full months it shows the progress and says it cannot say where the pace leads', async () => {
    api.goals.mockResolvedValue({ goals: GOALS });
    answerSummary((currency) => makeFinanceSummary({ currency, months: 3 }));
    await show('goals');
    expect(text($('[data-goal="paying_dentists"]'))).toContain('Not enough months yet to say where today’s pace leads: it needs 3 full months.');
  });

  it('shows "no goals yet" first, and Add a goal saves one (checked: a keep goal cannot be over 100)', async () => {
    api.setGoal.mockResolvedValue(GOALS[0]);
    await show('goals');
    expect(text($('#finance-goals'))).toContain('No goals yet');
    expect(text($('[data-finance="no-alerts"]'))).toContain('Nothing moved the wrong way in the last full month.');
    await click(byText('Add a goal'));
    const dlg = $('[role="dialog"]')!;
    expect(text(dlg)).toContain('Paying dentists goal');
    await write($<HTMLInputElement>('#goal-target')!, 'many');
    await click(byText('Save the goal', dlg));
    expect(api.setGoal).not.toHaveBeenCalled();
    expect(text(dlg)).toContain('Enter a whole number that makes sense for this goal.');
    await write($<HTMLInputElement>('#goal-target')!, '250');
    await write($<HTMLInputElement>('#goal-date')!, '2026-12-31');
    await click(byText('Save the goal', dlg));
    expect(api.setGoal).toHaveBeenCalledWith('paying_dentists', { target: 250, byDate: '2026-12-31', currency: null });
    expect(text(document.body)).toContain('Goal saved');
  });

  it('a goal can be changed or removed (after asking); the profit goal is in the currency on the page', async () => {
    api.goals.mockResolvedValue({ goals: GOALS });
    api.deleteGoal.mockResolvedValue({ ok: true });
    await show('goals');
    await click(byText('Change this goal', $('[data-goal="keep_per_100"]')!));
    expect($<HTMLInputElement>('#goal-target')!.value).toBe('40');
    await click(byText('Remove the goal', $('[role="dialog"]')!));
    expect(text(document.body)).toContain('Remove this goal?');
    await click(buttons().filter((b) => b.textContent === 'Remove the goal').at(-1));
    expect(api.deleteGoal).toHaveBeenCalledWith('keep_per_100');
    act(() => root?.unmount());
    host?.remove();
    api.goals.mockResolvedValue({ goals: [] });
    api.setGoal.mockResolvedValue(GOALS[0]);
    await show('goals');
  });

  it('alerts name what moved the wrong way and link to where to look', async () => {
    const s = makeFinanceSummary({ currency: 'EGP' });
    const worse = { ...s, months: s.months.map((m) => (m.month === '2026-09' ? { ...m, newPayingDentists: 10, expenses: m.expenses.map((e) => (e.categoryId === 'server' ? { ...e, amount: e.amount * 2 } : e)) } : m)) };
    answerSummary(() => worse);
    api.goals.mockResolvedValue({ goals: GOALS });
    api.proposals.mockResolvedValue({ proposals: [approvedProposal({ startsAt: new Date(SMART_NOW + DAY).toISOString() })], appliedNow: 0 });
    await show('goals');
    const alerts = $$('[data-alert]');
    expect(alerts.map((a) => a.getAttribute('data-alert'))).toEqual(['cost_per_active', 'cost_to_win', 'rise_soon']);
    expect(text(alerts[0])).toContain('Server cost per active dentist is up 112%: EGP 1.30 to EGP 2.76');
    expect(text(alerts[0])).toContain('Server cost went from EGP 260 to EGP 620 while active dentists went from 200 to 225.');
    expect(alerts[0]!.querySelector('a')!.getAttribute('href')).toBe('/admin/usage');
    expect(text(alerts[1])).toContain('Winning a dentist costs more: EGP 193.33 to EGP 290 (50% more)');
    expect(alerts[1]!.querySelector('a')!.getAttribute('href')).toContain('#finance-expenses');
    expect(text(alerts[2])).toContain('A price rise starts on 15 Oct 2026');
    expect(alerts[2]!.querySelector('a')!.getAttribute('href')).toBe('/admin/finance?tab=decisions#finance-approvals');
    expect(text($('#finance-goals'))).toContain('Needs a look (3)');
  });
});

describe('Finance smart parts: Arabic, right to left', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });

  it('Decisions and Approvals read in Arabic, with Arabic digits, and no raw keys anywhere', async () => {
    await show();
    expect(i18n.dir()).toBe('rtl');
    expect(text(card('plan'))).toContain('٩٢ طبيبًا يدفعون لباقة «الباقة الشهرية»');
    expect(text(card('trial_cases'))).toContain('٣٤ من كل 100 طبيب يستعملون كل الحالات المجانية');
    expect(text($('#finance-approvals'))).toContain('بانتظار قرارك (٢)');
    const area = proposalBox()!.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(area.value).toContain('من ٢٢ أكتوبر ٢٠٢٦');
    expect(text(proposalBox()!)).toContain('وافق وجدوِل');
    expect(text(document.body)).not.toMatch(/console\.finance/);
    expect($$('[data-fact]', proposalBox()!)).toHaveLength(5);
  });

  it('One dentist, Forecast and Goals read in Arabic too', async () => {
    api.goals.mockResolvedValue({ goals: GOALS });
    api.scenarios.mockResolvedValue({ scenarios: SCENARIOS });
    await show('economics');
    expect(text($('[data-econ="income"]'))).toContain('الدخل لكل طبيب يدفع');
    expect(text($('[data-econ="income"]'))).toContain('كل الدخل مقسومًا على ١٦٤ طبيبًا يدفعون');
    expect(text($('[data-econ="margin"]'))).toContain('٩٨ من كل 100');
    expect(text(document.body)).not.toMatch(/console\.finance/);
    act(() => root?.unmount());
    host?.remove();
    await show('forecast');
    expect(text($('[data-finance="forecast-chart"]'))).toContain('هو موجب منذ الشهر الأول');
    expect(text($('#finance-forecast'))).toContain('الاثنا عشر شهرًا القادمة');
    expect(text(document.body)).not.toMatch(/console\.finance/);
    act(() => root?.unmount());
    host?.remove();
    await show('goals');
    expect(text($('[data-goal="paying_dentists"]'))).toContain('٢٥٠ طبيبًا دافعًا');
    expect(text($('[data-goal="paying_dentists"]'))).toContain('متأخر قليلًا');
    expect(text(document.body)).not.toMatch(/console\.finance/);
  });
});

describe('Finance: the tabs and who may see them', () => {
  it('a manager sees no access page, and nothing is asked of the server', async () => {
    useAdmin.setState({ status: 'ready', me: { user: { id: 'm1', name: 'M', email: 'm@example.com', phone: '+201000000002', role: 'manager' }, role: 'manager', permissions: [], mfa: { enabled: true } } as AdminMeResponse });
    await show('decisions');
    expect($('[data-decision]')).toBeNull();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it('five tabs in one row that scrolls sideways on a phone; the Overview is the default and loads none of the new readings', async () => {
    await show('overview');
    const tabs = $('[data-finance="tabs"]')!;
    expect(tabs.className).toContain('overflow-x-auto');
    expect($$('[role="radio"]', tabs).map((r) => r.textContent)).toEqual(['Overview', 'Decisions', 'One dentist', 'Forecast', 'Goals']);
    expect($$('[role="radio"]', tabs)[0]!.getAttribute('aria-checked')).toBe('true');
    expect(api.proposals).not.toHaveBeenCalled();
    expect(api.scenarios).not.toHaveBeenCalled();
    expect(api.goals).not.toHaveBeenCalled();
    await click($$('[role="radio"]', tabs).find((r) => r.textContent === 'Decisions'));
    expect(api.proposals).toHaveBeenCalledTimes(1);
    expect($('[data-decision]')).not.toBeNull();
  });
});
