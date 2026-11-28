import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { TeamCostLine, teamCostText } from './TeamCostLine';
import type { TeamCostPlan } from './lead/cost';

vi.mock('@/features/billing/checkoutStore', async (orig) => ({
  ...(await orig<typeof import('@/features/billing/checkoutStore')>()),
  openAddCases: vi.fn(),
}));

let root: Root | null = null;
let host: HTMLElement | null = null;

async function render(plan: TeamCostPlan, opts: { online?: boolean; shared?: boolean } = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<TeamCostLine plan={plan} online={opts.online ?? true} shared={opts.shared} />));
}
const text = () => host?.textContent ?? '';
const line = () => host?.querySelector<HTMLElement>('[data-testid="team-cost"]') ?? null;

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await i18n.changeLanguage('en');
});

describe('TeamCostLine (English)', () => {
  it('a free shared case: how many are free and how many are left after this one, and that adding colleagues stays free', async () => {
    await render({ kind: 'free', total: 2, leftAfter: 1 });
    expect(text()).toContain('Your first 2 shared cases are free · 1 left after this one');
    expect(text()).toContain('Adding colleagues and updates stay free too.');
    expect(line()?.dataset.cost).toBe('free');
  });

  it('the last free one, and a single free one', async () => {
    await render({ kind: 'free', total: 2, leftAfter: 0 });
    expect(text()).toContain('Your first 2 shared cases are free · this is the last free one');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'free', total: 1, leftAfter: 0 }} online />));
    expect(text()).toContain('Your first shared case is free');
  });

  it('one case from the plan, the pack and the trial, with the count left and "the last one"', async () => {
    await render({ kind: 'charge', source: 'plan', price: 0, unlimited: false, leftAfter: 9 });
    expect(text()).toContain('Uses 1 credit from your plan (9 left)');
    expect(text()).toContain('You pay once for this case. Adding colleagues and updates stay free.');
    expect(line()?.dataset.cost).toBe('plan');
    await act(async () =>
      root!.render(<TeamCostLine plan={{ kind: 'charge', source: 'plan', price: 0, unlimited: false, leftAfter: 0 }} online />),
    );
    expect(text()).toContain('Uses 1 credit from your plan (the last one)');
    await act(async () =>
      root!.render(<TeamCostLine plan={{ kind: 'charge', source: 'plan', price: 0, unlimited: true, leftAfter: null }} online />),
    );
    expect(text()).toContain('Included in your plan');
    await act(async () =>
      root!.render(<TeamCostLine plan={{ kind: 'charge', source: 'trial', price: 0, unlimited: false, leftAfter: 2 }} online />),
    );
    expect(text()).toContain('Uses 1 of your free trial credits (2 left)');
    await act(async () =>
      root!.render(<TeamCostLine plan={{ kind: 'charge', source: 'bonus', price: 0, unlimited: false, leftAfter: 3 }} online />),
    );
    expect(text()).toContain('Uses 1 extra credit from your pack (3 left)');
  });

  it('one credit from the wallet, with its price', async () => {
    await render({ kind: 'charge', source: 'wallet', price: 1000, unlimited: false, leftAfter: null });
    expect(text()).toMatch(/Uses 1 credit \(.*10.*\)/);
    expect(line()?.dataset.cost).toBe('wallet');
  });

  it('offline: says it needs a connection the first time', async () => {
    await render({ kind: 'free', total: 2, leftAfter: 1 }, { online: false });
    expect(text()).toContain('Needs a connection the first time');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'free', total: 2, leftAfter: 1 }} online />));
    expect(text()).not.toContain('Needs a connection');
  });

  it('already paid: one calm line, and while shared that adding colleagues and updates are free', async () => {
    await render({ kind: 'paid' });
    expect(text()).toBe('Already paid for this case');
    expect(line()?.dataset.cost).toBe('paid');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'paid' }} online shared />));
    expect(text()).toBe('Already paid for this case Adding colleagues and updates are free.');
  });

  it('nothing is left: the same card as the export page, with its Recharge button, and the reason in plain words', async () => {
    await render({ kind: 'blocked', reason: 'limit_reached' });
    expect(host?.querySelector('[data-testid="out-of-cases"]')).not.toBeNull();
    expect(text()).toContain('You have no credits left. Recharge to share this case with colleagues.');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'blocked', reason: 'trial_exhausted' }} online />));
    expect(text()).toContain('You have used all your free trial credits. Recharge to share this case with colleagues.');
  });

  it('an old licence card: nothing at all', async () => {
    await render({ kind: 'open' });
    expect(host?.innerHTML).toBe('');
  });
});

describe('TeamCostLine (Arabic)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });

  it('says the same things in Arabic, with the counts', async () => {
    await render({ kind: 'free', total: 2, leftAfter: 1 });
    expect(text()).toContain('تبقى لك 1 بعد هذه');
    expect(text()).toContain('إضافة الزملاء والتحديثات تبقى مجانية أيضا.');
    await act(async () =>
      root!.render(<TeamCostLine plan={{ kind: 'charge', source: 'plan', price: 0, unlimited: false, leftAfter: 9 }} online />),
    );
    expect(text()).toContain('تبقى 9');
    expect(text()).toContain('تدفع مرة واحدة لهذه الحالة. إضافة الزملاء والتحديثات تبقى مجانية.');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'paid' }} online />));
    expect(text()).toBe('هذه الحالة مدفوعة بالفعل');
    await act(async () => root!.render(<TeamCostLine plan={{ kind: 'blocked', reason: 'limit_reached' }} online />));
    expect(text()).toContain('لم يتبق لديك رصيد. اشحن رصيدك لمشاركة هذه الحالة مع زملائك.');
  });

  it('offline in Arabic', async () => {
    await render({ kind: 'free', total: 2, leftAfter: 0 }, { online: false });
    expect(text()).toContain('هذه آخر حالة مجانية');
    expect(text()).toContain('يلزم الاتصال بالإنترنت في المرة الأولى');
  });
});

describe('teamCostText (the one-line footer)', () => {
  it('gives the sentence for every plan, and an empty string when nothing is forecast', () => {
    const t = i18n.getFixedT('en');
    expect(teamCostText({ kind: 'free', total: 2, leftAfter: 1 }, t, 'en')).toBe(
      'Your first 2 shared cases are free · 1 left after this one',
    );
    expect(teamCostText({ kind: 'charge', source: 'plan', price: 0, unlimited: false, leftAfter: 9 }, t, 'en')).toBe(
      'Uses 1 credit from your plan (9 left)',
    );
    expect(teamCostText({ kind: 'paid' }, t, 'en')).toBe('Already paid for this case');
    expect(teamCostText({ kind: 'blocked', reason: 'trial_exhausted' }, t, 'en')).toContain('Recharge');
    expect(teamCostText({ kind: 'open' }, t, 'en')).toBe('');
    expect(teamCostText({ kind: 'free', total: 2, leftAfter: 1 }, i18n.getFixedT('ar'), 'ar')).toContain('مجانية');
  });
});
