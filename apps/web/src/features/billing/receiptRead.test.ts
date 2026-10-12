import { describe, expect, it } from 'vitest';
import { receiptReadSchema } from '@casecapture/shared';
import { cairoToUtc, parseReceiptText, readFoundSomething, readReceiptImage, sha256Hex, type ReceiptTextReader } from './receiptRead';

/**
 * Sample texts are what the on-device reader returns for typical payment screenshots (one line per printed line). The exact wording of the
 * real apps is checked against real screenshots on the test site; these tables pin the rules.
 */

const NOW = Date.UTC(2026, 9, 13, 12, 0);
const parse = (t: string, confidence?: number) => parseReceiptText(t, { now: NOW, confidence });
// 12 Oct 2026 14:35 in Cairo (UTC+3: summer time ends on the last Thursday of October)
const OCT12_1435 = Date.UTC(2026, 9, 12, 11, 35);

describe('InstaPay, English', () => {
  const text = ['InstaPay', 'Transaction successful', '300.00 EGP', 'To: Dr Yousef Samy · 0100 142 0424', 'From: mona@instapay', 'Reference: 2410120915XK7Q2', 'Date: 12/10/2026 02:35 PM', 'Fees 0.00 EGP'].join('\n');
  it('reads app, amount, reference, receiver and time', () => {
    expect(parse(text, 0.91)).toEqual({ app: 'instapay', amount: 30000, ref: '2410120915XK7Q2', receiver: '01001420424', paidAt: OCT12_1435, confidence: 0.91 });
  });
  it('reads an InstaPay address as the receiver, and ignores the sender line', () => {
    const t = ['InstaPay', 'From: mona@instapay', 'To: drsamy@instapay', 'Amount EGP 1,250.50', 'Ref No: 99887766AB'].join('\n');
    expect(parse(t)).toMatchObject({ app: 'instapay', amount: 125050, receiver: 'drsamy@instapay', ref: '99887766AB' });
  });
});

describe('InstaPay, Arabic', () => {
  const text = ['إنستاباي', 'تمت العملية بنجاح', 'المبلغ ٣٠٠٫٠٠ جنيه', 'إلى: د. يوسف سامي ٠١٠٠١٤٢٠٤٢٤', 'رقم العملية', '٢٤١٠١٢٠٩١٥٧٧٣٣١', 'التاريخ ١٢/١٠/٢٠٢٦ ٠٢:٣٥ م', 'الرسوم ٠٫٠٠ جنيه'].join('\n');
  it('reads Arabic-Indic digits, labels split over two lines and the pm marker', () => {
    expect(parse(text)).toEqual({ app: 'instapay', amount: 30000, ref: '241012091577331', receiver: '01001420424', paidAt: OCT12_1435 });
  });
  it('reads "جنيه 300" and "٣٠٠ ج.م"', () => {
    expect(parse('انستا باي\nجنيه 300').amount).toBe(30000);
    expect(parse('انستا باي\n٣٠٠ ج.م').amount).toBe(30000);
  });
});

describe('Vodafone Cash, English', () => {
  const text = ['Vodafone Cash', 'Transfer Successful', 'Amount: EGP 500.00', 'To 01012345678', 'Transaction Number 123456789012', '12 Oct 2026 14:35'].join('\n');
  it('reads the wallet number, the long transaction number and a 24-hour time', () => {
    expect(parse(text)).toEqual({ app: 'vodafone_cash', amount: 50000, ref: '123456789012', receiver: '01012345678', paidAt: OCT12_1435 });
  });
  it('never takes the wallet balance for the payment', () => {
    const t = ['Vodafone Cash', 'Balance 4,000.00 EGP', 'Amount 200.00 EGP', 'Fees 1.50 EGP'].join('\n');
    expect(parse(t).amount).toBe(20000);
  });
});

describe('Vodafone Cash, Arabic', () => {
  const text = ['فودافون كاش', 'تم التحويل بنجاح', 'المبلغ: ٥٠٠ جنيه', 'إلى ٠١٠١٢٣٤٥٦٧٨', 'رقم العملية: ٩٨٧٦٥٤٣٢١٠٩٨', '١٢ أكتوبر ٢٠٢٦ ٢:٣٥ م'].join('\n');
  it('reads the Arabic month name and the plain amount', () => {
    expect(parse(text)).toEqual({ app: 'vodafone_cash', amount: 50000, ref: '987654321098', receiver: '01012345678', paidAt: OCT12_1435 });
  });
});

describe('what is left out', () => {
  it('garbage text gives an (almost) empty read', () => {
    expect(parse('lorem ipsum ## xq\n~~~ 12 ab\nhello world')).toEqual({});
    expect(parse('')).toEqual({});
    expect(parse('   \n\n')).toEqual({});
  });
  it('keeps only the confidence when nothing else was found', () => {
    expect(parse('zzz', 0.3)).toEqual({ confidence: 0.3 });
  });
  it('a date from the Hijri calendar (year 14xx) or from the future is not read', () => {
    expect(parse('InstaPay\n12/10/1448 14:35').paidAt).toBeUndefined();
    expect(parse('InstaPay\n12/10/2030 14:35').paidAt).toBeUndefined();
  });
  it('a date without a time is not read, and an impossible day is not read', () => {
    expect(parse('InstaPay\n12/10/2026').paidAt).toBeUndefined();
    expect(parse('InstaPay\n31/02/2026 10:00').paidAt).toBeUndefined();
  });
  it('a phone number is never taken for a transaction id', () => {
    expect(parse('InstaPay\nTransaction\n01012345678').ref).toBeUndefined();
  });
  it('an amount with no currency and no "Amount" label is not guessed', () => {
    expect(parse('InstaPay\n300').amount).toBeUndefined();
  });
  it('clamps the confidence to 0..1', () => {
    expect(parse('InstaPay', 7).confidence).toBe(1);
  });
  it('every read fits the shared contract', () => {
    for (const t of ['InstaPay\nAmount 10.00 EGP', 'garbage', 'فودافون كاش\nالمبلغ ٥٠ جنيه']) expect(receiptReadSchema.safeParse(parse(t, 0.5)).success).toBe(true);
  });
});

describe('what counts as a read', () => {
  it('needs the amount or the transaction id', () => {
    expect(readFoundSomething({ app: 'instapay' })).toBe(false);
    expect(readFoundSomething({ amount: 100 })).toBe(true);
    expect(readFoundSomething({ ref: 'ABCD1234' })).toBe(true);
  });
});

describe('Cairo time', () => {
  it('uses summer time in October and winter time in January', () => {
    expect(cairoToUtc(2026, 10, 12, 14, 35)).toBe(Date.UTC(2026, 9, 12, 11, 35));
    expect(cairoToUtc(2026, 1, 12, 14, 35)).toBe(Date.UTC(2026, 0, 12, 12, 35));
  });
});

describe('the picture', () => {
  it('fingerprints the bytes (SHA-256, 64 lower-case hex)', async () => {
    expect(await sha256Hex(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('joins the fingerprint, the reader text and its confidence (0..100 -> 0..1)', async () => {
    const reader: ReceiptTextReader = async () => ({ text: 'InstaPay\n300.00 EGP\nRef: ABC123456', confidence: 80 });
    const r = await readReceiptImage(new Blob(['abc']), reader, { now: NOW });
    expect(r).toMatchObject({ app: 'instapay', amount: 30000, ref: 'ABC123456', confidence: 0.8, imageHash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
    expect(receiptReadSchema.safeParse(r).success).toBe(true);
  });
  it('rejects when the reader fails', async () => {
    await expect(readReceiptImage(new Blob(['x']), async () => Promise.reject(new Error('timeout')))).rejects.toThrow('timeout');
  });
});
