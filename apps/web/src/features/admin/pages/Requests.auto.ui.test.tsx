import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse, AdminPaymentRequestDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import type { AutoDecision, RechargeFields } from '@/features/billing/autoDecision';

const list = vi.fn();
const undoAuto = vi.fn();
vi.mock('../api', () => ({ adminApi: { requests: { list: (...a: unknown[]) => list(...a), undoAuto: (...a: unknown[]) => undoAuto(...a), approve: vi.fn(), reject: vi.fn(), bulkApprove: vi.fn() } } }));
vi.mock('@/features/billing/api', () => ({ billingApi: { plans: async () => ({ plans: [] }) } }));
vi.mock('@/features/billing/parts', async (orig) => ({ ...(await orig<typeof import('@/features/billing/parts')>()), ReceiptThumb: () => <span data-receipt /> }));

import { useAdmin } from '../access';
import Requests from './Requests';

type Row = AdminPaymentRequestDto & RechargeFields;
const NOW = Date.now();
const HOUR = 3_600_000;

const checks = (failed: AutoDecision['checks'][number]['id'][] = [], notes: Record<string, string> = {}): AutoDecision['checks'] =>
  (['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap'] as const).map((id) => ({ id, ok: !failed.includes(id), ...(notes[id] ? { note: notes[id] } : {}) }));
const decision = (mode: AutoDecision['mode'], outcome: AutoDecision['outcome'], failed: AutoDecision['checks'][number]['id'][] = [], notes: Record<string, string> = {}): AutoDecision => ({ mode, outcome, checks: checks(failed, notes), at: NOW - 2 * 60_000 });

function row(id: string, name: string, amount: number, extra: Partial<Row> = {}): Row {
  return {
    id,
    kind: 'topup',
    planCode: null,
    planName: null,
    billing: null,
    packCode: null,
    packName: null,
    packCases: null,
    topupAmount: amount,
    topupBonus: null,
    amount,
    method: 'instapay',
    referenceCode: `CC-${id}`,
    senderPhone: '01012345678',
    transactionRef: `TX${id}`,
    status: 'pending',
    adminNote: null,
    decidedAt: null,
    createdAt: new Date(NOW - HOUR).toISOString(),
    preview: { kind: 'topup', amount } as never,
    receiptUrl: `/v1/r/${id}`,
    receiptMime: 'image/png',
    user: { id: `u${id}`, name, phone: '01012345678', email: `${id}@x.io` },
    currentPlan: { planId: 'trial', name: 'Free trial', billing: null, endsAt: null, trialRemaining: 3 },
    ...extra,
  } as Row;
}

const ROWS: Row[] = [
  row('1', 'Dr Mona Hassan', 30_000, { status: 'approved', decidedAt: new Date(NOW - 120_000).toISOString(), auto: decision('live', 'approve'), autoApprovedAt: new Date(NOW - 120_000).toISOString(), undoUntil: new Date(NOW + 2.5 * 24 * HOUR).toISOString() }),
  row('2', 'Dr Omar Nabil', 50_000, { auto: decision('live', 'hold', ['amount', 'history'], { amount: 'amount read 50 EGP' }), read: { amount: 5_000, ref: 'REF-OMAR-1', app: 'instapay', confidence: 0.82 } }),
  row('3', 'Dr Sara Adel', 100_000, { auto: decision('live', 'hold', ['cap']) }),
  row('4', 'Dr Karim Zaher', 30_000, { auto: decision('live', 'hold', ['ref_unused']) }),
  row('5', 'Dr Dina Fawzy', 30_000, { auto: decision('dry_run', 'approve') }),
  row('6', 'Dr Hany Sobhy', 30_000, { auto: decision('dry_run', 'hold', ['sender']) }),
  row('7', 'Dr Old Request', 30_000, {}),
  row('8', 'Dr Late Window', 30_000, { status: 'approved', auto: decision('live', 'approve'), undoUntil: new Date(NOW - HOUR).toISOString() }),
];

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  list.mockReset().mockResolvedValue({ items: ROWS, nextCursor: null });
  undoAuto.mockReset().mockResolvedValue({});
  await i18n.changeLanguage('en');
  window.matchMedia = ((query: string) => ({ matches: query.includes('min-width: 768px'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  useAdmin.setState({ status: 'ready', me: { permissions: ['requests.decide', 'requests.view'] } as unknown as AdminMeResponse });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
});

const tick = () => act(async () => new Promise((r) => setTimeout(r, 0)));
async function show(initial = '/admin/requests') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[initial]}>
        <Requests />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await tick();
  await tick();
}
const click = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const flat = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').replace(new RegExp(String.fromCharCode(160), 'g'), ' ').trim();
const cell = (id: string) => [...host!.querySelectorAll<HTMLElement>('[data-auto-label]')].find((c) => flat(c.closest('tr, li, article') ?? c).includes(`CC-${id}`));
const radios = () => [...host!.querySelectorAll<HTMLElement>('[role="radio"]')];
const chip = (label: string) => radios().find((r) => r.textContent === label)!;

describe('the filter chips', () => {
  it('are All / Approved automatically / Held / Dry run, with All on at first and no auto filter sent', async () => {
    await show();
    expect(radios().map((r) => r.textContent)).toEqual(['All', 'Approved automatically', 'Held', 'Dry run']);
    expect(chip('All').getAttribute('aria-checked')).toBe('true');
    expect(list.mock.calls[0]![0].auto).toBe('');
  });

  it('each chip asks the server for its own list, and an automatic approval is not hidden by the "Pending" status', async () => {
    await show();
    expect(list.mock.calls[0]![0].status).toBe('pending');
    await click(chip('Approved automatically'));
    await tick();
    const last = () => list.mock.calls.at(-1)![0];
    expect(last()).toMatchObject({ auto: 'approved', status: 'all' });
    await click(chip('Held'));
    await tick();
    expect(last().auto).toBe('held');
    await click(chip('Dry run'));
    await tick();
    expect(last().auto).toBe('dry');
    await click(chip('All'));
    await tick();
    expect(last().auto).toBe('');
  });

  it('start from the address, so a link to "Held" opens on it', async () => {
    await show('/admin/requests?auto=held');
    expect(chip('Held').getAttribute('aria-checked')).toBe('true');
    expect(list.mock.calls[0]![0].auto).toBe('held');
  });
});

describe('the label on each row', () => {
  it('Auto (green) with "all checks passed" for a live approval', async () => {
    await show();
    const c = cell('1')!;
    expect(c.getAttribute('data-auto-label')).toBe('auto');
    expect(flat(c)).toContain('Auto');
    expect(flat(c)).toContain('Approved automatically · 2 minutes ago · all checks passed');
    expect(c.querySelector('span')!.className).toContain('bg-ok-soft');
  });

  it('For you (amber) with the failed checks in plain words, the amount read when there is one', async () => {
    await show();
    const c = cell('2')!;
    expect(c.getAttribute('data-auto-label')).toBe('for_you');
    expect(flat(c)).toContain('For you');
    expect(flat(c)).toContain('Held: amount read EGP 50 ≠ EGP 500 · first payment');
    expect(c.querySelector('span')!.className).toContain('bg-warn-soft');
    expect(flat(cell('3')!)).toContain('Held: above your cap');
  });

  it('Suspicious (red) when the transaction id was used before or the picture was seen before', async () => {
    await show();
    const c = cell('4')!;
    expect(c.getAttribute('data-auto-label')).toBe('suspicious');
    expect(flat(c)).toContain('Suspicious');
    expect(flat(c)).toContain('Held: transaction id used before');
    expect(c.querySelector('span')!.className).toContain('bg-danger-soft');
  });

  it('in a dry run it reads "Would approve" / "Would hold", grey, so the owner can watch', async () => {
    await show();
    const a = cell('5')!;
    expect(a.getAttribute('data-auto-label')).toBe('would_approve');
    expect(flat(a)).toContain('Would approve');
    expect(a.querySelector('span')!.className).toContain('bg-surface-2');
    const h = cell('6')!;
    expect(flat(h)).toContain('Would hold');
    expect(flat(h)).toContain('Dry run · sender phone differs');
    expect(h.querySelector('span')!.className).toContain('bg-surface-2');
  });

  it('a method whose automatic approval is off reads "Manual" (grey) with the reason, and still has its checks', async () => {
    list.mockResolvedValue({ items: [row('10', 'Dr Off Method', 30_000, { auto: decision('off', 'hold', ['amount']) }), row('11', 'Dr Off Green', 30_000, { auto: decision('off', 'hold') })], nextCursor: null });
    await show();
    const c = cell('10')!;
    expect(c.getAttribute('data-auto-label')).toBe('manual');
    expect(flat(c)).toContain('Manual');
    expect(flat(c)).toContain('Manual · automatic approval is off for this method · ');
    expect(c.querySelector('span')!.className).toContain('bg-surface-2');
    expect(flat(cell('11')!)).toContain('Manual · automatic approval is off for this method');
    await click([...c.querySelectorAll('button')].find((b) => b.textContent === 'Checks'));
    expect(document.querySelectorAll('[role="dialog"] [data-check]')).toHaveLength(8);
  });

  it('"Manual" is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    list.mockResolvedValue({ items: [row('10', 'Dr Off Method', 30_000, { auto: decision('off', 'hold') })], nextCursor: null });
    await show();
    expect(flat(cell('10')!)).toContain('يدوي · الاعتماد التلقائي متوقف لهذه الوسيلة');
  });

  it('a request with no automatic decision has no label', async () => {
    await show();
    expect(cell('7')).toBeUndefined();
  });

  it('the labels are in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show();
    expect(flat(cell('1')!)).toContain('تلقائي');
    expect(flat(cell('2')!)).toContain('لك');
    expect(flat(cell('4')!)).toContain('مشبوه');
    expect(flat(cell('5')!)).toContain('كان سيعتمد');
    expect(flat(cell('6')!)).toContain('كان سيحتجز');
  });
});

describe('the checks, in the detail view', () => {
  it('lists every check with a pass or fail in plain words, plus what was read from the picture', async () => {
    await show();
    await click([...cell('2')!.querySelectorAll('button')].find((b) => b.textContent === 'Checks'));
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(flat(dlg)).toContain('Automatic checks');
    const items = [...dlg.querySelectorAll<HTMLElement>('[data-check]')];
    expect(items.map((i) => i.dataset.check)).toEqual(['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap']);
    const amount = items[0]!;
    expect(amount.dataset.ok).toBe('false');
    expect(flat(amount)).toContain('The amount in the picture is not the amount asked');
    expect(flat(amount)).toContain('amount read 50 EGP');
    expect(flat(items[1]!)).toContain('Your receiving number or reference appears');
    expect(items[1]!.dataset.ok).toBe('true');
    expect(flat(items[6]!)).toContain('This is the dentist’s first payment');
    expect(flat(dlg)).toContain('REF-OMAR-1');
    expect(flat(dlg)).toContain('InstaPay');
    expect(flat(dlg)).toContain('82%');
  });

  it('says so when no checks were recorded or nothing was read', async () => {
    list.mockResolvedValue({ items: [row('9', 'Dr No Checks', 30_000, { auto: { mode: 'dry_run', outcome: 'hold', checks: [], at: NOW } })], nextCursor: null });
    await show();
    await click([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Checks'));
    expect(flat(document.querySelector('[role="dialog"]'))).toContain('No checks were recorded for this request.');
    expect(flat(document.querySelector('[role="dialog"]'))).toContain('Nothing was read from the picture.');
  });

  it('every check has its words in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await show();
    await click([...cell('2')!.querySelectorAll('button')].find((b) => b.textContent === 'الفحوص'));
    const items = [...document.querySelectorAll<HTMLElement>('[role="dialog"] [data-check]')];
    expect(items).toHaveLength(8);
    for (const i of items) expect(flat(i)).toMatch(/[؀-ۿ]/);
  });
});

describe('undoing an automatic approval', () => {
  const undoButtons = () => [...host!.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === 'Undo automatic approval');

  it('shows the button with the time left only while the undo window is open, for an approved request', async () => {
    await show();
    expect(undoButtons()).toHaveLength(1); // row 1 only: row 8 is past its window, the others are not approved
    expect(flat(undoButtons()[0]!.parentElement)).toContain('2 days left to undo');
  });

  it('asks first, then calls undo-auto for that request and loads the list again', async () => {
    await show();
    const before = list.mock.calls.length;
    await click(undoButtons()[0]);
    const confirm = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;
    expect(flat(confirm)).toContain('Undo this automatic approval?');
    expect(flat(confirm)).toContain('Dr Mona Hassan');
    expect(flat(confirm)).toContain('2 days left to undo');
    expect(undoAuto).not.toHaveBeenCalled();
    await click([...confirm.querySelectorAll('button')].find((b) => b.textContent === 'Undo approval'));
    await tick();
    expect(undoAuto).toHaveBeenCalledWith('1');
    expect(list.mock.calls.length).toBeGreaterThan(before);
  });

  it('keeps the approval when the question is cancelled', async () => {
    await show();
    await click(undoButtons()[0]);
    const confirm = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;
    await click([...confirm.querySelectorAll('button')].find((b) => b.textContent === 'Cancel'));
    await tick();
    expect(undoAuto).not.toHaveBeenCalled();
  });

  it('says plainly when it is too late (the server refuses)', async () => {
    const { ApiError } = await import('@/features/auth/api');
    undoAuto.mockRejectedValue(new ApiError(409, 'undo_expired'));
    await show();
    await click(undoButtons()[0]);
    const confirm = document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;
    await click([...confirm.querySelectorAll('button')].find((b) => b.textContent === 'Undo approval'));
    await tick();
    expect(document.body.textContent).toContain('We could not undo it.');
  });

  it('is also in the detail view, and is not offered to someone who cannot decide', async () => {
    await show();
    await click([...cell('1')!.querySelectorAll('button')].find((b) => b.textContent === 'Checks'));
    expect([...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent === 'Undo automatic approval')).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    useAdmin.setState({ status: 'ready', me: { permissions: ['requests.view'] } as unknown as AdminMeResponse });
    await show();
    expect(undoButtons()).toHaveLength(0);
  });
});
