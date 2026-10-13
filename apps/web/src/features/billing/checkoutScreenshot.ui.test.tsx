import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentPreview, PlansResponse, WalletResponse } from '@casecapture/shared';
import i18n from '@/i18n';

vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));
vi.mock('./receiptRead', async (orig) => ({ ...(await orig<typeof import('./receiptRead')>()), scanReceiptImage: vi.fn() }));

import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from './api';
import { CheckoutHost } from './CheckoutDialog';
import { openTopupCheckout, useCheckout } from './checkoutStore';
import { useBilling } from './store';
import { toFormData } from './logic';
import { scanReceiptImage, type ReceiptRead, type ReceiptScan } from './receiptRead';
import type { DentistAutoDecision, RechargeRequest } from './autoDecision';

/**
 * "Recharge without typing": the screenshot step (attach -> reading -> fields with a tick -> send) and the result screens. The reader and the
 * server are replaced; what is checked is what the dentist sees and what goes up.
 */

const NBSP = new RegExp(String.fromCharCode(160), 'g');
const clean = (s: string | null | undefined) => (s ?? '').replace(NBSP, ' ');

const PAYMENT = { instapay: { ipa: 'dr@instapay', link: '', holder: 'Yousef Samy' }, vodafone_cash: { number: '01001420424', holder: 'Yousef Samy' }, note_en: '', note_ar: '' } as unknown as PlansResponse['payment'];
const PLANS = { plans: [], packs: [], payment: PAYMENT, currency: 'EGP', globalFeatures: {} } as unknown as PlansResponse;
const WALLET = { enabled: true, minTopup: 10_000, topupAmounts: [30_000], tiers: [], balance: 0, negative: false, casesLeft: 0, pricePerCase: 1000, level: null, currency: 'EGP', ledger: [] } as unknown as WalletResponse;
const PREVIEW = { kind: 'topup', amount: 30_000, isUpgrade: false, extraDays: 0, startsAt: '', endsAt: '', scheduled: false, renewsNow: false, poolCases: null, topup: { amount: 30_000, bonus: 0, total: 30_000 } } as unknown as PaymentPreview;

const READ: ReceiptRead = { app: 'instapay', amount: 30_000, ref: '2410120915XK7Q2', receiver: '01001420424', paidAt: 1_790_000_000_000, confidence: 0.9, imageHash: 'a'.repeat(64) };
const decision = (mode: DentistAutoDecision['mode'], outcome: DentistAutoDecision['outcome']): DentistAutoDecision => ({ mode, outcome, at: 1 });
const requestOf = (auto: DentistAutoDecision | null): RechargeRequest => ({ id: 'r1', kind: 'topup', amount: 30_000, referenceCode: 'CC-1234', status: 'pending', auto }) as unknown as RechargeRequest;

let root: Root | null = null;
let host: HTMLElement | null = null;
const scan = vi.mocked(scanReceiptImage);
/** The reader as these tests think of it: it hands back the read (the screen hint is the exception, see `scan` below). */
const reader = {
  mockReset: () => scan.mockReset(),
  mockResolvedValue: (read: ReceiptRead) => scan.mockResolvedValue({ read }),
  mockRejectedValue: (e: Error) => scan.mockRejectedValue(e),
  mockImplementation: (fn: () => Promise<ReceiptRead>) => scan.mockImplementation(async () => ({ read: await fn() })),
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: null });
  useBilling.setState({ plans: PLANS, plansState: { status: 'ready', error: null }, plansStale: false, subscription: null, wallet: WALLET });
  useSession.setState({ online: true, user: { phone: '01012345678' } as never });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  URL.createObjectURL = () => 'blob:shot';
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(billingApi, 'preview').mockResolvedValue(PREVIEW);
  reader.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useCheckout.setState({ target: null });
  useAppConfig.setState({ config: null });
  vi.restoreAllMocks();
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
async function mountHost() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <CheckoutHost />
      </MemoryRouter>,
    ),
  );
  await flush();
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const text = () => clean(dialog()?.textContent);
const button = (label: string | RegExp) => [...dialog().querySelectorAll('button')].find((b) => (typeof label === 'string' ? clean(b.textContent) === label : label.test(clean(b.textContent)))) as HTMLButtonElement | undefined;
const click = (el: Element | undefined) => act(async () => void (el as HTMLElement).click());
const input = (id: string) => dialog().querySelector<HTMLInputElement>(`#${id}`);
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
async function attach(selector = 'input[data-shot-input]') {
  const file = dialog().querySelector<HTMLInputElement>(selector)!;
  Object.defineProperty(file, 'files', { value: [new File(['x'], 'shot.png', { type: 'image/png' })], configurable: true });
  await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
  await flush();
}
async function toScreenshotStep() {
  openTopupCheckout(30_000);
  await mountHost();
  await act(async () => void (await new Promise((r) => setTimeout(r, 450)))); // the top-up price is asked after the typing pauses
  await click(button('Continue to payment'));
  await click(button(/I’ve paid/));
}
const ticks = () => dialog().querySelectorAll('[data-read-ok]').length;

describe('the screenshot step: before a picture', () => {
  it('shows the per-app instructions, one big Attach button, "no typing needed", and no typed fields', async () => {
    await toScreenshotStep();
    expect(text()).toContain('Pay EGP 300, then attach the screenshot');
    expect(text()).toContain('InstaPay: on the success screen open “More details”, then take a screenshot');
    expect(text()).toContain('Vodafone Cash: take a screenshot of the success screen, with the transaction number showing');
    expect(text()).toContain('A real screenshot, not a photo of the screen taken with another phone');
    expect(button('Attach the payment screenshot')).toBeDefined();
    expect(text()).toContain('No typing needed: the app reads the picture on your phone.');
    expect(dialog().querySelector('input[data-shot-input]')!.getAttribute('accept')).toBe('image/*');
    expect(input('ck-ref')).toBeNull();
    expect(button('Send')!.disabled).toBe(true);
  });
});

describe('the screenshot step: reading and the fields', () => {
  it('shows "reading on your phone" while the picture is read, then the fields with a tick on each one that was read', async () => {
    let release!: (r: ReceiptRead) => void;
    reader.mockImplementation(() => new Promise<ReceiptRead>((r) => (release = r)));
    await toScreenshotStep();
    await attach();
    expect(text()).toContain('Reading the picture on your phone…');
    expect(dialog().querySelector('[data-reading]')).not.toBeNull();
    expect(button('Send')!.disabled).toBe(true);
    await act(async () => release(READ));
    await flush();
    expect(dialog().querySelector('[data-reading]')).toBeNull();
    expect(text()).toContain('Amount read from the picture');
    expect(text()).toContain('Transaction id read from the picture');
    expect(text()).toContain('Sent to (read from the picture)');
    expect(text()).toContain('Your phone (from your account)');
    expect(ticks()).toBe(3);
    expect(input('ck-amount')!.value).toBe('300');
    expect(input('ck-ref')!.value).toBe('2410120915XK7Q2');
    expect(input('ck-receiver')!.value).toBe('01001420424');
    expect(input('ck-phone')!.value).toBe('01012345678');
    expect(button('Send')!.disabled).toBe(false);
  });

  it('a field the dentist changes loses its tick and its "read from the picture" label', async () => {
    reader.mockResolvedValue(READ);
    await toScreenshotStep();
    await attach();
    await type(input('ck-amount')!, '350');
    expect(ticks()).toBe(2);
    expect(text()).not.toContain('Amount read from the picture');
    expect(text()).toContain('Amount in the picture');
  });

  it('a field the reader could not read stays empty, without a tick, and says so', async () => {
    reader.mockResolvedValue({ ...READ, receiver: undefined, amount: undefined });
    await toScreenshotStep();
    await attach();
    expect(ticks()).toBe(1);
    expect(input('ck-amount')!.value).toBe('');
    expect(text()).toContain('We could not read this. Type it if you can.');
  });

  it('says so, without blocking, when the picture shows another amount than this recharge', async () => {
    reader.mockResolvedValue({ ...READ, amount: 5_000 });
    await toScreenshotStep();
    await attach();
    expect(text()).toContain('The picture shows EGP 50 but this recharge is EGP 300.');
    expect(button('Send')!.disabled).toBe(false);
  });

  it('replacing the picture reads the new one; removing it goes back to the Attach button', async () => {
    reader.mockResolvedValue(READ);
    await toScreenshotStep();
    await attach();
    await attach();
    expect(scan).toHaveBeenCalledTimes(2);
    await click(dialog().querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!);
    expect(button('Attach the payment screenshot')).toBeDefined();
    expect(input('ck-ref')).toBeNull();
  });
});

describe('sending', () => {
  it('sends the read fields as JSON with the file, and no typed transaction id was needed', async () => {
    reader.mockResolvedValue(READ);
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    await click(button('Send'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    const fields = submit.mock.calls[0]![0];
    expect(fields).toMatchObject({ kind: 'topup', topupAmount: 30_000, method: 'instapay', senderPhone: '+201012345678', transactionRef: '2410120915XK7Q2' });
    expect(fields.read).toEqual({ app: 'instapay', amount: 30_000, ref: '2410120915XK7Q2', receiver: '01001420424', paidAt: 1_790_000_000_000, confidence: 0.9, imageHash: 'a'.repeat(64) });
    const body = toFormData(fields, new Blob(['x']), 'shot.png');
    expect(JSON.parse(body.get('read') as string)).toEqual(fields.read);
  });

  it('sends what the dentist corrected (the amount in piasters), and a field they emptied is left out', async () => {
    reader.mockResolvedValue(READ);
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    await type(input('ck-amount')!, '300.50');
    await type(input('ck-receiver')!, '');
    await click(button('Send'));
    await flush();
    const read = submit.mock.calls[0]![0].read!;
    expect(read.amount).toBe(30_050);
    expect(read.receiver).toBeUndefined();
  });

  it('the transaction id may be emptied when the picture had it: the read id still goes up', async () => {
    reader.mockResolvedValue(READ);
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    await type(input('ck-ref')!, '');
    await click(button('Send'));
    await flush();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0].transactionRef).toBe('');
    expect(submit.mock.calls[0]![0].read!.ref).toBe('2410120915XK7Q2');
  });

  it('an amount that is not an amount stops the send and says so', async () => {
    reader.mockResolvedValue(READ);
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    await type(input('ck-amount')!, '3x0');
    await click(button('Send'));
    await flush();
    expect(submit).not.toHaveBeenCalled();
    expect(text()).toContain('Enter the amount in pounds, for example 300.');
  });
});

describe('the result screens', () => {
  async function sendWith(auto: DentistAutoDecision | null) {
    reader.mockResolvedValue(READ);
    vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(auto));
    await toScreenshotStep();
    await attach();
    await click(button('Send'));
    await flush();
  }

  it('live + approve: "Approved · EGP 300 added", green', async () => {
    await sendWith(decision('live', 'approve'));
    const box = dialog().querySelector('[data-outcome="approved"]')!;
    expect(clean(box.textContent)).toContain('Approved · EGP 300 added');
    expect(clean(box.textContent)).toContain('Your credits are ready. Reference CC-1234.');
    expect(box.className).toContain('bg-ok-soft');
  });

  it('live + hold: "Received · being checked" with the owner name, amber', async () => {
    await sendWith(decision('live', 'hold'));
    const box = dialog().querySelector('[data-outcome="received"]')!;
    expect(clean(box.textContent)).toContain('Received · being checked');
    expect(clean(box.textContent)).toContain('Dr Yousef Samy will confirm it shortly. You will get a notification.');
    expect(box.className).toContain('bg-warn-soft');
  });

  it('dry run: only the second screen, even when the system would approve (the dentist never sees the labels)', async () => {
    await sendWith(decision('dry_run', 'approve'));
    expect(dialog().querySelector('[data-outcome="approved"]')).toBeNull();
    expect(text()).toContain('Received · being checked');
    expect(text()).not.toMatch(/Approved|dry|Would approve|Auto/i);
  });

  it('no decision at all (older server, or the switch is off): the same "received" screen', async () => {
    await sendWith(null);
    expect(text()).toContain('Received · being checked');
  });

  it('is in Arabic too', async () => {
    reader.mockResolvedValue(READ);
    let answer!: (r: RechargeRequest) => void;
    vi.spyOn(billingApi, 'submit').mockImplementation(() => new Promise<RechargeRequest>((r) => (answer = r)));
    await toScreenshotStep();
    await attach();
    await click(button('Send'));
    await act(async () => void (await i18n.changeLanguage('ar')));
    await act(async () => answer(requestOf(decision('live', 'approve'))));
    await flush();
    expect(text()).toContain('تمت الموافقة');
    expect(text()).toContain('رصيدك جاهز.');
  });
});

describe('when the picture cannot be read, or the switch is off', () => {
  it('a reader error: "We could not read the picture. Type the transaction id." and the old typed fields, with only the fingerprint sent', async () => {
    reader.mockRejectedValue(new Error('timeout'));
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    expect(text()).toContain('We could not read the picture. Type the transaction id.');
    expect(input('ck-ref')!.value).toBe('');
    await click(button('Send request'));
    await flush();
    expect(submit).not.toHaveBeenCalled(); // the id is required again
    await type(input('ck-ref')!, 'TX123456');
    await click(button('Send request'));
    await flush();
    const fields = submit.mock.calls[0]![0];
    expect(fields.transactionRef).toBe('TX123456');
    expect(Object.keys(fields.read ?? {})).toEqual(['imageHash']);
  });

  it('a picture with nothing readable in it counts as a failed read', async () => {
    reader.mockResolvedValue({ confidence: 0.1 });
    await toScreenshotStep();
    await attach();
    expect(text()).toContain('We could not read the picture. Type the transaction id.');
  });

  it('numbers in Arabic numerals: says so instead of the general failure, and the typed fields are there', async () => {
    const answer: ReceiptScan = { read: { app: 'vodafone_cash', confidence: 0.4 }, note: 'arabic_digits' };
    scan.mockResolvedValue(answer);
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    await toScreenshotStep();
    await attach();
    expect(text()).toContain('The numbers on this screenshot are written in Arabic numerals, which the app cannot read yet. Type the amount and the transaction number.');
    expect(text()).not.toContain('We could not read the picture. Type the transaction id.');
    expect(input('ck-ref')!.value).toBe('');
    await type(input('ck-ref')!, 'TX123456');
    await click(button('Send request'));
    await flush();
    expect(submit.mock.calls[0]![0].transactionRef).toBe('TX123456');
    expect(Object.keys(submit.mock.calls[0]![0].read ?? {}).sort()).toEqual(['confidence', 'imageHash']);
  });

  it('numbers in Arabic numerals, in Arabic', async () => {
    scan.mockResolvedValue({ read: { confidence: 0.4 }, note: 'arabic_digits' });
    await toScreenshotStep();
    await attach();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('الأرقام في هذه اللقطة مكتوبة بالأرقام العربية (١٢٣) والتطبيق لا يقرؤها بعد. اكتب المبلغ ورقم العملية.');
  });

  it('"I would rather type" leads to the typed way', async () => {
    await toScreenshotStep();
    await click(button('I would rather type the transaction id'));
    expect(input('ck-ref')).not.toBeNull();
    expect(button('Send request')).toBeDefined();
    expect(scan).not.toHaveBeenCalled();
  });

  it('the owner switch off: the old typed receipt step, nothing is read, and nothing extra goes up', async () => {
    useAppConfig.setState({ config: { paymentsRead: false } as never });
    const submit = vi.spyOn(billingApi, 'submit').mockResolvedValue(requestOf(null));
    openTopupCheckout(30_000);
    await mountHost();
    await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
    await click(button('Continue to payment'));
    await click(button(/I’ve paid — add receipt/));
    expect(button('Attach the payment screenshot')).toBeUndefined();
    await type(input('ck-ref')!, 'TX123456');
    const file = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'r.png', { type: 'image/png' })], configurable: true });
    await act(async () => void file.dispatchEvent(new Event('change', { bubbles: true })));
    await click(button('Send request'));
    await flush();
    expect(scan).not.toHaveBeenCalled();
    expect(submit.mock.calls[0]![0].read).toBeUndefined();
    expect(text()).toContain('Request sent');
  });
});

describe('what is sent as a form', () => {
  it('leaves `read` out when there is none', () => {
    const fd = toFormData({ kind: 'pack', packCode: 'p', method: 'instapay', senderPhone: '0101', transactionRef: 'X', clientRequestId: 'c' }, new Blob(['x']), 'r.png');
    expect(fd.has('read')).toBe(false);
  });
});

describe('the payment instructions: the InstaPay phone number', () => {
  const withInstapay = (instapay: object) => useBilling.setState({ plans: { ...PLANS, payment: { ...PAYMENT, instapay: { ...(PAYMENT as { instapay: object }).instapay, ...instapay } } } as PlansResponse });
  const toPayStep = async () => {
    openTopupCheckout(30_000);
    await mountHost();
    await act(async () => void (await new Promise((r) => setTimeout(r, 450))));
    await click(button('Continue to payment'));
  };

  it('shows the number with a Copy button next to the address, only when the owner set it', async () => {
    withInstapay({ number: '+201099887766' });
    await toPayStep();
    expect(text()).toContain('InstaPay phone number');
    expect(text()).toContain('+201099887766');
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay phone number"]')).not.toBeNull();
    // the address is still there, with its own Copy
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay address"]')).not.toBeNull();
  });

  it('shows nothing extra when no number is set', async () => {
    withInstapay({ number: '' });
    await toPayStep();
    expect(text()).not.toContain('InstaPay phone number');
    expect(dialog().querySelector('button[aria-label="Copy: InstaPay phone number"]')).toBeNull();
  });

  it('a phone number alone is enough to pay with InstaPay (no "not available" warning), and the label is in Arabic too', async () => {
    withInstapay({ ipa: '', link: '', number: '+201099887766' });
    await toPayStep();
    await act(async () => void (await i18n.changeLanguage('ar')));
    expect(text()).toContain('رقم هاتف إنستاباي');
    expect(text()).toContain('+201099887766');
    expect(text()).not.toContain(i18n.t('checkout.methodUnavailable'));
  });

  it('without address, link or number the method is still "not set up yet"', async () => {
    withInstapay({ ipa: '', link: '', number: '' });
    await toPayStep();
    expect(text()).toContain('This payment method isn’t set up yet.');
  });
});
