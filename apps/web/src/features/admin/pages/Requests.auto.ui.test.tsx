import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_CHECKS, type AdminMeResponse, type AdminPaymentRequestDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import type { AutoDecision, RechargeFields } from '@/features/billing/autoDecision';

const list = vi.fn();
const undoAuto = vi.fn();
const reread = vi.fn();
vi.mock('../api', () => ({ adminApi: { requests: { list: (...a: unknown[]) => list(...a), undoAuto: (...a: unknown[]) => undoAuto(...a), reread: (...a: unknown[]) => reread(...a), approve: vi.fn(), reject: vi.fn(), bulkApprove: vi.fn() } } }));
vi.mock('@/features/billing/api', () => ({ billingApi: { plans: async () => ({ plans: [] }) } }));
vi.mock('@/features/billing/parts', async (orig) => ({ ...(await orig<typeof import('@/features/billing/parts')>()), ReceiptThumb: () => <span data-receipt /> }));

import { useAdmin } from '../access';
import Requests from './Requests';

type Row = AdminPaymentRequestDto & RechargeFields;
const NOW = Date.now();
const HOUR = 3_600_000;

const checks = (failed: AutoDecision['checks'][number]['id'][] = [], notes: Record<string, string> = {}): AutoDecision['checks'] =>
  AUTO_CHECKS.map((id) => ({ id, ok: !failed.includes(id), ...(notes[id] ? { note: notes[id] } : {}) }));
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
  reread.mockReset();
  await i18n.changeLanguage('en');
  window.matchMedia = ((query: string) => ({ matches: query.includes('min-width: 768px'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  useAdmin.setState({ status: 'ready', me: { role: 'owner', permissions: ['requests.decide', 'requests.view'] } as unknown as AdminMeResponse });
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
    expect(document.querySelectorAll('[role="dialog"] [data-check]')).toHaveLength(11);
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
    expect(items.map((i) => i.dataset.check)).toEqual(['method', 'status', 'amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap', 'unedited']);
    const amount = items[2]!;
    expect(amount.dataset.ok).toBe('false');
    expect(flat(amount)).toContain('The amount in the picture is not the amount asked');
    expect(flat(amount)).toContain('amount read 50 EGP');
    expect(flat(items[3]!)).toContain('Your receiving number or reference appears');
    expect(items[3]!.dataset.ok).toBe('true');
    expect(flat(items[8]!)).toContain('This is the dentist’s first payment');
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
    expect(items).toHaveLength(11);
    for (const i of items) expect(flat(i)).toMatch(/[؀-ۿ]/);
  });

  it('the three new checks have plain words, pass and fail, in English and Arabic', async () => {
    const failing = row('12', 'Dr New Checks', 30_000, { auto: decision('live', 'hold', ['method', 'status', 'unedited'], { method: 'picture is Vodafone Cash, method chosen InstaPay' }) });
    list.mockResolvedValue({ items: [failing], nextCursor: null });
    await show();
    expect(flat(cell('12')!)).toContain('Held: wrong payment app · payment not completed · looks edited');
    await click([...cell('12')!.querySelectorAll('button')].find((b) => b.textContent === 'Checks'));
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const by = (id: string) => dlg.querySelector<HTMLElement>(`[data-check="${id}"]`)!;
    expect(flat(by('method'))).toContain('The picture is from another payment app than the one chosen');
    expect(flat(by('method'))).toContain('picture is Vodafone Cash, method chosen InstaPay');
    expect(flat(by('status'))).toContain('The picture does not show a completed payment');
    expect(flat(by('unedited'))).toContain('The picture looks edited');
    expect(flat(by('amount'))).toContain('The amount in the picture is the amount asked');
    for (const lng of ['ar'] as const) {
      await act(async () => void (await i18n.changeLanguage(lng)));
      for (const id of ['method', 'status', 'unedited']) expect(flat(by(id))).toMatch(/[؀-ۿ]/);
      expect(flat(by('method'))).toContain('الصورة من تطبيق دفع غير الذي اختاره الطبيب');
    }
  });
});

describe('what the AI read, in the detail view', () => {
  const ai = (extra: Record<string, unknown> = {}) => ({
    v: 1 as const,
    provider: 'workers_ai',
    model: '@cf/moonshotai/kimi-k2.6',
    ms: 6130,
    at: NOW,
    ok: true,
    issues: [],
    extra: { status: 'success' as const, fee: 0, total: 30_000, sender: '01012345678', receiverName: 'Yousef S***', digits: 'western' as const, edited: { value: true, reason: 'fonts differ' }, ...extra },
    raw: '{"status":"success","amount":300}',
  });
  const open = async (r: Row) => {
    list.mockResolvedValue({ items: [r], nextCursor: null });
    await show();
    await click([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Checks' || b.textContent === 'الفحوص'));
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  };
  const withAi = (extra: Partial<Row> = {}) =>
    row('20', 'Dr Read', 30_000, { auto: decision('live', 'hold', ['unedited']), read: { app: 'instapay', status: 'success', amount: 30_000, ref: 'REF-AI-1', receiver: 'casecapture@instapay', paidAt: NOW - HOUR, confidence: 0.9, by: 'server', edited: true }, ai: ai(), ...extra });

  it('shows what the server judged, the extras, which AI read it and how long it took, with the AI\'s own answer folded away', async () => {
    const dlg = await open(withAi());
    const t = flat(dlg);
    expect(t).toContain('What the AI read from the picture');
    for (const part of ['InstaPay', 'Payment status', 'Completed', 'EGP 300', 'REF-AI-1', 'casecapture@instapay', 'Yousef S***', '01012345678', 'Western (123)', 'Looks edited', 'Yes: fonts differ', '90%']) expect(t).toContain(part);
    expect(flat(dlg.querySelector('[data-reader-line]'))).toBe('Read by Cloudflare AI · @cf/moonshotai/kimi-k2.6 in 6.1 s');
    // (was a native <details>; the shared SectionFold now: a real button, closed, the answer kept in the page)
    const raw = dlg.querySelector<HTMLElement>('[data-ai-raw]')!;
    expect(raw.querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('false');
    expect(flat(raw)).toContain('The AI’s own answer');
    expect(raw.textContent).toContain('{"status":"success","amount":300}');
  });

  it('says in plain words why the AI could not read it, for every failure reason (English and Arabic)', async () => {
    const reasons = ['no_key', 'disabled', 'budget', 'rate_limited', 'timeout', 'provider_error', 'refused', 'bad_output', 'unsupported_file', 'too_large'] as const;
    for (const reason of reasons) {
      expect(i18n.exists(`console.payAuto.reason.${reason}`, { lng: 'en' })).toBe(true);
      expect(i18n.exists(`console.payAuto.reason.${reason}`, { lng: 'ar' })).toBe(true);
    }
    const dlg = await open(row('21', 'Dr Failed', 30_000, { auto: decision('live', 'hold', ['amount']), ai: { v: 1, provider: 'workers_ai', ms: 12000, at: NOW, ok: false, reason: 'timeout', issues: [], extra: {} } }));
    expect(flat(dlg.querySelector('[data-reader-line]'))).toBe('The AI could not read it: the AI took too long.');
    expect(flat(dlg)).toContain('Nothing was read from the picture.');
    expect(dlg.querySelector('[data-ai-raw]')).toBeNull();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(flat(dlg.querySelector('[data-reader-line]'))).toContain('استغرقت الخدمة وقتًا طويلًا');
  });

  it('an old request read on a phone still shows its read, without a reader line', async () => {
    const dlg = await open(row('22', 'Dr Old', 30_000, { auto: decision('live', 'hold'), read: { amount: 30_000, ref: 'OLD-REF-1', app: 'vodafone_cash' } }));
    expect(flat(dlg)).toContain('OLD-REF-1');
    expect(flat(dlg)).toContain('Vodafone Cash');
    expect(dlg.querySelector('[data-reader-line]')).toBeNull();
  });

  it('"Read again" is for the owner, on a request that is still waiting: it asks, shows the new answer in the same row, and approves nothing', async () => {
    const before = withAi();
    const after = withAi({ read: { ...before.read!, amount: 31_000 }, auto: decision('live', 'hold', []) });
    reread.mockResolvedValue({ request: after, ok: true });
    const dlg = await open(before);
    const btn = [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Read again') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(flat(dlg)).toContain('Asks the AI to read the saved picture once more. It never approves anything.');
    await click(btn);
    await tick();
    expect(reread).toHaveBeenCalledWith('20');
    expect(flat(document.querySelector('[role="dialog"]'))).toContain('EGP 310');
    expect(document.body.textContent).toContain('Read again. Check the new answer.');
  });

  it('when the AI gives no answer, nothing changes and the owner is told why', async () => {
    reread.mockResolvedValue({ request: withAi(), ok: false, reason: 'timeout' });
    const dlg = await open(withAi());
    await click([...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Read again'));
    await tick();
    expect(document.body.textContent).toContain('The AI could not read it this time: the AI took too long. Nothing was changed.');
    expect(flat(document.querySelector('[role="dialog"]'))).toContain('EGP 300');
  });

  it('is disabled when the request is no longer waiting, and is not offered to anyone but the owner', async () => {
    const dlg = await open(withAi({ status: 'approved' }));
    expect(([...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Read again') as HTMLButtonElement).disabled).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    document.body.innerHTML = '';
    useAdmin.setState({ status: 'ready', me: { role: 'payments', permissions: ['requests.decide', 'requests.view'] } as unknown as AdminMeResponse });
    const other = await open(withAi());
    expect([...other.querySelectorAll('button')].some((b) => b.textContent === 'Read again')).toBe(false);
  });

  it('"Read again" in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const dlg = await open(withAi());
    expect([...dlg.querySelectorAll('button')].some((b) => b.textContent === 'اقرأها مرة أخرى')).toBe(true);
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
