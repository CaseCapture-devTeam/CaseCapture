import { describe, expect, it } from 'vitest';
import { receiptReadSchema } from '@casecapture/shared';
import type { EngineLine } from '../reader/engine';
import type { Word } from '../reader/types';
import { mergeReadings } from './receiptMerge';
import { RECEIPT_SAMPLES, type ReceiptSample } from './receiptSamples.fixture';
import { cairoToUtc, parseReceiptText, readFoundSomething, readReceiptImage, scanReceiptImage, sha256Hex, type ReceiptPass, type ReceiptReader } from './receiptRead';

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

/* ------------------------------ real layouts ------------------------------ */

/** Both readings merged (what the app does when it has them), then parsed. */
const readSample = (s: ReceiptSample, both = true) => {
  const m = mergeReadings(s.eng, both ? s.mixed : null, s);
  return { merged: m, read: parseReceiptText(m.lines.join('\n'), { now: NOW, bigNumber: m.bigNumber, arabicDigits: m.arabicDigits }) };
};

describe('real payment screens (layouts measured with the app reader; names and numbers invented)', () => {
  it('InstaPay, English, sent to a phone: the amount sits above its caption and its currency is misread', () => {
    const expected = { app: 'instapay', amount: 65000, ref: '482019375561', receiver: '01055501234', paidAt: Date.UTC(2026, 9, 12, 19, 42) };
    expect(readSample(RECEIPT_SAMPLES.instapayEnglishToPhone).read).toEqual(expected);
    // one English reading is enough for an English screen
    expect(readSample(RECEIPT_SAMPLES.instapayEnglishToPhone, false).read).toEqual(expected);
  });

  it('InstaPay, English, sent to an address: the stray ". 34" of the mixed reading is not the amount', () => {
    const expected = { app: 'instapay', amount: 1000, ref: '590271846335', receiver: 'lab.partner@instapay', paidAt: Date.UTC(2026, 9, 12, 14, 17) };
    expect(readSample(RECEIPT_SAMPLES.instapayEnglishToAddress).read).toEqual(expected);
    expect(readSample(RECEIPT_SAMPLES.instapayEnglishToAddress, false).read).toEqual(expected);
    expect(readSample(RECEIPT_SAMPLES.instapayEnglishToAddress).merged.lines.join('\n')).not.toContain('34');
  });

  it('InstaPay, Arabic, photographed while collapsed: only the big amount is there', () => {
    const { read } = readSample(RECEIPT_SAMPLES.instapayArabicCollapsedPhoto);
    expect(read.amount).toBe(430000);
    expect(read.ref).toBeUndefined();
    expect(read.receiver).toBeUndefined();
    expect(read.paidAt).toBeUndefined();
  });

  it('Vodafone Cash, Arabic, Western digits: the total minus the fee, the number after "إلى", the id that starts with 0', () => {
    const { read } = readSample(RECEIPT_SAMPLES.vodafoneArabicWesternDigits);
    expect(read).toEqual({ app: 'vodafone_cash', amount: 150000, ref: '024810375562', receiver: '01055501234', paidAt: Date.UTC(2026, 9, 4, 6, 41) });
  });

  it('Vodafone Cash, Arabic, Arabic-Indic digits in a display font: nothing numeric is reported', () => {
    const { merged, read } = readSample(RECEIPT_SAMPLES.vodafoneArabicIndicDigits);
    expect(merged.arabicDigits).toBe(true);
    expect(read.amount).toBeUndefined();
    expect(read.ref).toBeUndefined();
    expect(read.receiver).toBeUndefined();
    expect(read.paidAt).toBeUndefined();
    expect(read.app).toBe('vodafone_cash');
  });
});

describe('the amount, never guessed', () => {
  it('a fee row or a total-with-fee row is never taken as the payment', () => {
    expect(parse('InstaPay\nFees 1.50 EGP').amount).toBeUndefined();
    expect(parse('InstaPay\nTotal 301.00 EGP\nFees 1.00 EGP\nAmount 300.00 EGP').amount).toBe(30000);
    expect(parse('فودافون كاش\nالرسوم ١ جنيه\nالمبلغ الكلي المستحق ٣٠١ جنيه\nالمبلغ ٣٠٠ جنيه').amount).toBe(30000);
  });
  it('the total minus the fee, when the screen prints both', () => {
    expect(parse('Vodafone Cash\nFees 1 EGP\nTotal 301 EGP').amount).toBe(30000);
    expect(parse('فودافون كاش\nالرسوم 1 جنيه\nالإجمالي 1501 جنيه').amount).toBe(150000);
  });
  it('a total with no fee label anywhere is the amount', () => {
    expect(parse('InstaPay\nTotal 450.00 EGP').amount).toBe(45000);
  });
  it('a fee label whose number could not be read leaves the amount out', () => {
    expect(parse('Vodafone Cash\nFees\nTotal 301 EGP').amount).toBeUndefined();
    expect(parse('Vodafone Cash\nFees xx\nTotal 301 EGP\n301 EGP').amount).toBeUndefined();
  });
  it('amount + fee must equal the total, or the amount is left out', () => {
    expect(parse('InstaPay\nAmount 300 EGP\nFees 1 EGP\nTotal 301 EGP').amount).toBe(30000);
    expect(parse('InstaPay\nAmount 300 EGP\nFees 1 EGP\nTotal 305 EGP').amount).toBeUndefined();
    expect(parseReceiptText('InstaPay\nFees 1 EGP\nTotal 305 EGP', { now: NOW, bigNumber: '300' }).amount).toBeUndefined();
    expect(parseReceiptText('InstaPay\nFees 1 EGP\nTotal 301 EGP', { now: NOW, bigNumber: '300' }).amount).toBe(30000);
  });
  it('the number above the caption: only when that line is just an amount (the currency may be garbled)', () => {
    expect(parse('InstaPay\n650 ce\nTransfer Amount').amount).toBe(65000);
    expect(parse('InstaPay\n10 ecP\nTransfer Amount').amount).toBe(1000);
    expect(parse('فودافون كاش\n150 جنية\nاجمالي المبلغ').amount).toBe(15000);
    expect(parse('فودافون كاش\n150\nاجمالي المبلعغ').amount).toBe(15000); // the reader's spelling mistake
    expect(parse('InstaPay\n1% 4\nTransfer Amount').amount).toBeUndefined();
    expect(parse('InstaPay\n12 Oct 2026\nTransfer Amount').amount).toBeUndefined();
  });
  it('the number below the caption, when the line above is not an amount', () => {
    expect(parse('InstaPay\nMore details\nمبلغ التحويل\n300 جنيه').amount).toBe(30000);
  });
  it('the number on the caption line wins over the biggest number', () => {
    expect(parseReceiptText('InstaPay\nAmount 300 EGP', { now: NOW, bigNumber: '999' }).amount).toBe(30000);
  });
  it('the biggest number stands in when no caption gives one, and beats a stray number above a caption', () => {
    expect(parseReceiptText('InstaPay\n4', { now: NOW, bigNumber: '4,300' }).amount).toBe(430000);
    expect(parseReceiptText('InstaPay\n7\nTransfer Amount', { now: NOW, bigNumber: '650' }).amount).toBe(65000);
    expect(parseReceiptText('InstaPay\nlorem', { now: NOW, bigNumber: 'abc' }).amount).toBeUndefined();
  });
  it('times, dates, phones and ids are not amounts', () => {
    expect(parse('InstaPay\nAmount\n12/10/2026 10:42').amount).toBeUndefined();
    expect(parse('InstaPay\nAmount 01012345678').amount).toBeUndefined();
  });
});

describe('the receiver', () => {
  it('looks up to four lines below the label and stops at a sender, reference or date label', () => {
    expect(parse('To\nname one\nname two\nname three\n01011112222').receiver).toBe('01011112222');
    expect(parse('To\na\nb\nc\nd\n01011112222').receiver).toBeUndefined();
    expect(parse('To\nname\nReference\n01011112222').receiver).toBeUndefined();
    expect(parse('To\nname\nFrom\n01011112222').receiver).toBeUndefined();
    expect(parse('To\nname\nDate: 12/10/2026\n01011112222').receiver).toBeUndefined();
  });
  it('never takes the sender: a line that starts with "From" / "من" and the two lines after it', () => {
    expect(parse('من\nsender name\n01011112222\nإلى\nname\n01033334444').receiver).toBe('01033334444');
    expect(parse('From\nname\nmona@instapay\nTo\nname\nlab@instapay').receiver).toBe('lab@instapay');
  });
  it('one unlabelled address is not guessed; with two or more, the last one (the sender is printed first)', () => {
    expect(parse('InstaPay\ndr@instapay').receiver).toBeUndefined();
    expect(parse('InstaPay\n01011112222').receiver).toBeUndefined();
    expect(parse('InstaPay\nmona@instapay\nlab@instapay').receiver).toBe('lab@instapay');
    expect(parse('Vodafone Cash\n01011112222\n01033334444').receiver).toBe('01033334444');
  });
  it('a phone is not found inside a longer number', () => {
    expect(parse('To\n210105550123499').receiver).toBeUndefined();
  });
});

describe('the transaction id', () => {
  it('without a label, one stand-alone run of 10-16 digits that is not a phone', () => {
    expect(parse('InstaPay\n482019375561').ref).toBe('482019375561');
    expect(parse('InstaPay\n024810375562').ref).toBe('024810375562');
    expect(parse('InstaPay\n01012345678').ref).toBeUndefined();
  });
  it('two candidates, or a date line, leave it out', () => {
    expect(parse('InstaPay\n482019375561\n590271846335').ref).toBeUndefined();
    expect(parse('InstaPay\n482019375561\n482019375561').ref).toBe('482019375561');
    expect(parse('InstaPay\n2026101210421\n12/10/2026').ref).toBe('2026101210421');
    expect(parse('InstaPay\n12/10/2026 482019375561').ref).toBeUndefined();
  });
  it('a 12-digit id that starts with 0 is kept when a label names it', () => {
    expect(parse('رقم العملية\n024810375562').ref).toBe('024810375562');
    expect(parse('Reference 024810375562').ref).toBe('024810375562');
  });
});

describe('the app', () => {
  it('Vodafone Cash screens print no name: their phrases tell, with the reader’s last-letter mistakes', () => {
    expect(parse('المبلغ الكلي المستحق 1501 جنيه').app).toBe('vodafone_cash');
    expect(parse('لقد تم الدفع بنجاح!').app).toBe('vodafone_cash');
    expect(parse('لقد تم الدفع بنجام!').app).toBe('vodafone_cash');
    expect(parse('رقم العملية\njqk\n150 جنيه').app).toBe('vodafone_cash');
    expect(parse('رقم العملية').app).toBeUndefined();
  });
  it('InstaPay by its address too', () => {
    expect(parse('From\ndr.sample@instapay').app).toBe('instapay');
  });
});

describe('Arabic-Indic digits that cannot be read', () => {
  it('report no amount, id, receiver or time, only the app and the confidence', () => {
    const text = ['فودافون كاش', 'المبلغ 300 جنيه', 'إلى 01012345678', 'رقم العملية 482019375561', '12/10/2026 14:35'].join('\n');
    expect(parseReceiptText(text, { now: NOW, arabicDigits: true, confidence: 0.4 })).toEqual({ app: 'vodafone_cash', confidence: 0.4 });
  });
});

/* ------------------------------ the picture ------------------------------ */

/** A fake reading made of plain text lines (one word per token, stacked rows, nothing near the 4 % of a big number). */
function textReading(text: string, confidence: number) {
  const lines: EngineLine[] = text.split('\n').map((t, i) => {
    const words: Word[] = t.split(' ').map((s, j) => ({ text: s, conf: confidence, x0: 10 + j * 120, y0: 10 + i * 40, x1: 120 + j * 120, y1: 30 + i * 40 }));
    return { text: t, conf: confidence, x0: 10, y0: 10 + i * 40, x1: 10 + words.length * 120, y1: 30 + i * 40, words };
  });
  return { lines, width: 1000, height: 40 * lines.length + 40, confidence };
}
const textOnly = (text: string, confidence: number): ReceiptReader => async (_img, pass) => (pass === 'english' ? textReading(text, confidence) : null);

/** A reader that serves a fixture sample, and notes which readings were asked for. */
function sampleReader(s: ReceiptSample, asked: ReceiptPass[] = [], mixed: 'ok' | 'none' | 'fail' = 'ok'): ReceiptReader {
  return async (_img, pass) => {
    asked.push(pass);
    if (pass === 'english') return { lines: s.eng, width: s.width, height: s.height, confidence: 80 };
    if (mixed === 'fail') throw new Error('timeout');
    return mixed === 'none' ? null : { lines: s.mixed, width: s.width, height: s.height, confidence: 60 };
  };
}

describe('the picture', () => {
  it('fingerprints the bytes (SHA-256, 64 lower-case hex)', async () => {
    expect(await sha256Hex(new Blob(['abc']))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('joins the fingerprint, the reader text and its confidence (0..100 -> 0..1)', async () => {
    const r = await readReceiptImage(new Blob(['abc']), textOnly('InstaPay\n300.00 EGP\nRef: ABC123456', 80), { now: NOW });
    expect(r).toMatchObject({ app: 'instapay', amount: 30000, ref: 'ABC123456', confidence: 0.8, imageHash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
    expect(receiptReadSchema.safeParse(r).success).toBe(true);
  });
  it('rejects when the reader fails', async () => {
    await expect(readReceiptImage(new Blob(['x']), async () => Promise.reject(new Error('timeout')))).rejects.toThrow('timeout');
  });

  it('an English screen needs one reading: when the first gives everything, the Arabic one is never asked for', async () => {
    const asked: ReceiptPass[] = [];
    const { read, note } = await scanReceiptImage(new Blob(['abc']), sampleReader(RECEIPT_SAMPLES.instapayEnglishToPhone, asked), { now: NOW });
    expect(asked).toEqual(['english']);
    expect(note).toBeUndefined();
    expect(read).toMatchObject({ amount: 65000, ref: '482019375561', receiver: '01055501234', confidence: 0.8 });
  });
  it('otherwise the second reading is merged in: the Arabic labels give the amount, the digits stay the English ones', async () => {
    const asked: ReceiptPass[] = [];
    const { read } = await scanReceiptImage(new Blob(['abc']), sampleReader(RECEIPT_SAMPLES.vodafoneArabicWesternDigits, asked), { now: NOW });
    expect(asked).toEqual(['english', 'mixed']);
    expect(read).toMatchObject({ app: 'vodafone_cash', amount: 150000, ref: '024810375562', receiver: '01055501234', paidAt: Date.UTC(2026, 9, 4, 6, 41) });
    expect(read.confidence).toBeCloseTo(0.7, 5); // the mean of the two readings that made it
    expect(receiptReadSchema.safeParse(read).success).toBe(true);
  });
  it('without Arabic data, or when the second reading fails, the first result stands', async () => {
    for (const mixed of ['none', 'fail'] as const) {
      const asked: ReceiptPass[] = [];
      const { read, note } = await scanReceiptImage(new Blob(['abc']), sampleReader(RECEIPT_SAMPLES.vodafoneArabicWesternDigits, asked, mixed), { now: NOW });
      expect(asked).toEqual(['english', 'mixed']);
      expect(note).toBeUndefined();
      expect(read).toMatchObject({ ref: '024810375562', receiver: '01055501234', confidence: 0.8 });
      expect(read.amount).toBeUndefined();
    }
  });
  it('an aborted second reading rejects (the dentist moved on)', async () => {
    const ctrl = new AbortController();
    const reader: ReceiptReader = async (_img, pass) => {
      if (pass === 'mixed') {
        ctrl.abort();
        throw new Error('aborted');
      }
      return textReading('InstaPay', 80);
    };
    await expect(scanReceiptImage(new Blob(['x']), reader, { signal: ctrl.signal })).rejects.toThrow('aborted');
  });
  it('Arabic-Indic digits: a hint for the screen, and nothing numeric from either reading', async () => {
    const { read, note } = await scanReceiptImage(new Blob(['abc']), sampleReader(RECEIPT_SAMPLES.vodafoneArabicIndicDigits), { now: NOW });
    expect(note).toBe('arabic_digits');
    expect(Object.keys(read).sort()).toEqual(['app', 'confidence', 'imageHash']);
    expect(read.app).toBe('vodafone_cash');
  });
  it('the merged result is never poorer than the English reading alone', async () => {
    // the English reading finds the id and the receiver; the mixed reading lost them (an invented, broken mixed reading)
    const eng = textReading('InstaPay\nTo\n01011112222\nReference\n482019375561', 80);
    const broken = textReading('InstaPay', 50);
    const reader: ReceiptReader = async (_img, pass) => (pass === 'english' ? eng : broken);
    const { read } = await scanReceiptImage(new Blob(['x']), reader, { now: NOW });
    expect(read).toMatchObject({ receiver: '01011112222', ref: '482019375561' });
  });
});
