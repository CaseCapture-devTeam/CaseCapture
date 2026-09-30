import { describe, expect, it } from 'vitest';
import { describeNotification, formatMoneyExact, ledgerKindKey, parsePounds, requestTitle, toFormData } from './logic';
import { notificationText } from './notifications';

describe('parsePounds (the "other amount" box)', () => {
  it('reads whole pounds as piasters, Arabic digits too', () => {
    expect(parsePounds('250')).toBe(25_000);
    expect(parsePounds(' 50 ')).toBe(5_000);
    expect(parsePounds('٢٥٠')).toBe(25_000);
    expect(parsePounds('۲۵۰')).toBe(25_000);
  });
  it('refuses anything that is not a whole number above zero', () => {
    for (const bad of ['', 'abc', '0', '-5', '12.5', '1,000', '12345678']) expect(parsePounds(bad), bad).toBeNull();
  });
});

describe('formatMoneyExact', () => {
  it('shows cents only when there are some', () => {
    expect(formatMoneyExact(500, 'en')).toMatch(/5$/);
    expect(formatMoneyExact(250, 'en')).toMatch(/2\.50$/);
    expect(formatMoneyExact(-300, 'en')).toMatch(/3/);
  });
});

describe('top-up requests and notices', () => {
  it('sends the amount as digits in the form and never a plan or pack code', () => {
    const fd = toFormData({ kind: 'topup', topupAmount: 25_000, method: 'instapay', senderPhone: '01011112222', transactionRef: ' TX1 ', clientRequestId: 'c1' }, new Blob(['x']), 'r.png');
    expect(Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'receipt'))).toEqual({
      kind: 'topup',
      topupAmount: '25000',
      method: 'instapay',
      senderPhone: '01011112222',
      transactionRef: 'TX1',
      clientRequestId: 'c1',
    });
  });
  it('names a top-up in both languages', () => {
    expect(requestTitle({ kind: 'topup', planName: null, packName: null }, 'en')).toBe('Wallet top-up');
    expect(requestTitle({ kind: 'topup', planName: null, packName: null }, 'ar')).toBe('شحن المحفظة');
  });
  it('turns an approved top-up notification into a wallet message', () => {
    const n = { type: 'payment_approved' as const, data: { kind: 'topup', amount: 25_000, bonus: 4_000, credited: 29_000 } };
    expect(describeNotification(n, 'en')).toEqual({ kind: 'topup_added', amount: 25_000, bonus: 4_000, credited: 29_000 });
    const t = ((k: string, o?: Record<string, string>) => `${k}|${JSON.stringify(o ?? {})}`) as never;
    const text = notificationText(n, t, 'en');
    expect(text.title).toContain('notice.topupAdded');
    expect(text.body).toContain('notice.topupBonus');
    expect(notificationText({ ...n, data: { kind: 'topup', amount: 6_000, bonus: 0, credited: 6_000 } }, t, 'en').body).toBe('');
  });
  it('maps ledger kinds to their words and unknown kinds to a neutral one', () => {
    expect(ledgerKindKey('charge')).toBe('wallet.kind.charge');
    expect(ledgerKindKey('something')).toBe('wallet.kind.other');
  });
});
