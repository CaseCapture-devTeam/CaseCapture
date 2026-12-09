import { describe, expect, it } from 'vitest';
import { normalizeAiRead, parseAmountText } from './normalize.js';

// Every name and number below is invented. The layouts are the five kinds of screen the dentists really send (described in docs/payment-screens-real-layouts.md).
const NOW = Date.UTC(2026, 9, 13, 12, 0); // 13 Oct 2026 12:00 UTC = 15:00 in Cairo (summer time)
const ctx = { now: NOW };

/** A plausible, fully valid model answer; each test overrides what it needs. */
const answer = (over: Record<string, unknown> = {}) => ({
  app: 'instapay',
  status: 'success',
  amount: 650,
  amount_text: '650',
  fee: null,
  total: null,
  currency: null,
  receiver: '01055501234',
  receiver_name_masked: 'KARIM A*** H***',
  sender: 'dr.sample@instapay',
  reference: '482019375561',
  paid_at: '2026-10-12T22:42',
  digits_script: 'western',
  looks_edited: { value: false, reason: null },
  confidence: 0.93,
  ...over,
});

const cairo = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h - 3, mi); // Cairo is UTC+3 in October

describe('the real layouts, as a plausible model answer', () => {
  it('InstaPay (English), money sent to a phone number', () => {
    const r = normalizeAiRead(answer(), ctx);
    expect(r.issues).toEqual([]);
    expect(r.read).toEqual({ app: 'instapay', amount: 65000, ref: '482019375561', receiver: '01055501234', paidAt: cairo(2026, 10, 12, 22, 42), confidence: 0.93 });
    expect(r.extra).toEqual({ status: 'success', sender: 'dr.sample@instapay', receiverName: 'KARIM A*** H***', digits: 'western', edited: { value: false } });
  });

  it('InstaPay (English), money sent to an InstaPay address', () => {
    const r = normalizeAiRead(answer({ amount: 10, amount_text: '10', receiver: 'Lab.Partner@InstaPay', receiver_name_masked: 'NADIA E*** N*** A***', reference: '590271846335', paid_at: '2026-10-12T17:17' }), ctx);
    expect(r.issues).toEqual([]);
    expect(r.read).toEqual({ app: 'instapay', amount: 1000, ref: '590271846335', receiver: 'lab.partner@instapay', paidAt: cairo(2026, 10, 12, 17, 17), confidence: 0.93 });
  });

  it('InstaPay (Arabic): the big amount with a thousands comma', () => {
    const r = normalizeAiRead(answer({ amount: 4300, amount_text: '4,300', receiver: null, receiver_name_masked: null, sender: null, reference: null, paid_at: null, confidence: 0.6 }), ctx);
    expect(r.issues).toEqual([]);
    expect(r.read).toEqual({ app: 'instapay', amount: 430000, confidence: 0.6 });
  });

  it('Vodafone Cash (Arabic): the amount is neither the fee nor the total with the fee', () => {
    const r = normalizeAiRead(
      answer({ app: 'vodafone_cash', amount: 750, amount_text: '750', fee: 5, total: 755, currency: 'جنيه', receiver: '010 5550 1234', receiver_name_masked: null, sender: '01055507788', reference: '024810375562', paid_at: '2026-10-04T09:41' }),
      ctx,
    );
    expect(r.issues).toEqual([]);
    expect(r.read).toEqual({ app: 'vodafone_cash', amount: 75000, ref: '024810375562', receiver: '01055501234', paidAt: cairo(2026, 10, 4, 9, 41), confidence: 0.93 });
    expect(r.extra).toMatchObject({ fee: 500, total: 75500, currency: 'EGP', sender: '01055507788', digits: 'western' });
  });

  // Known limit, measured on real screens, NOT worked around: on the Vodafone Cash screen printed in Arabic-Indic digits the model reads the amount (and
  // usually the reference) but misreads the receiver's phone. A misread phone is still a well-formed number, so it passes here; the receiver check in the payment
  // flow then fails and the request is held for a person, which is the safe outcome.
  it('Vodafone Cash with Arabic-Indic digits, returned as Western digits', () => {
    const r = normalizeAiRead(answer({ app: 'vodafone_cash', amount: 4300, amount_text: '٤٬٣٠٠', fee: 0, total: 4300, currency: 'جنيه', reference: '٠٢٤٨١٠٣٧٥٥٦٢', receiver: '٠١٠٥٥٥٠١٢٣٤', paid_at: '٢٠٢٦-١٠-٠٤T٠٩:٤١', digits_script: 'arabic_indic' }), ctx);
    expect(r.issues).toEqual([]);
    expect(r.read).toMatchObject({ amount: 430000, ref: '024810375562', receiver: '01055501234', paidAt: cairo(2026, 10, 4, 9, 41) });
    expect(r.extra.digits).toBe('arabic_indic');
  });
});

describe('the amount is never trusted', () => {
  it('is dropped when it does not equal the amount as printed', () => {
    const r = normalizeAiRead(answer({ amount: 650, amount_text: '6,500' }), ctx);
    expect(r.read.amount).toBeUndefined();
    expect(r.issues).toContain('amount_text_mismatch');
  });

  it('is dropped when the amount as printed is missing', () => {
    const r = normalizeAiRead(answer({ amount_text: null }), ctx);
    expect(r.read.amount).toBeUndefined();
    expect(r.issues).toContain('amount_text_missing');
  });

  it('is dropped when the printed text holds two numbers or a badly grouped one', () => {
    expect(normalizeAiRead(answer({ amount_text: '650 + 5' }), ctx).issues).toContain('amount_text_mismatch');
    expect(normalizeAiRead(answer({ amount: 4300, amount_text: '43,00' }), ctx).issues).toContain('amount_text_mismatch');
    expect(normalizeAiRead(answer({ amount: 4.3, amount_text: '4.300' }), ctx).issues).toContain('amount_text_mismatch');
  });

  it('is dropped (never fixed) when amount + fee is not the total', () => {
    const r = normalizeAiRead(answer({ app: 'vodafone_cash', amount: 755, amount_text: '755', fee: 5, total: 755 }), ctx);
    expect(r.read.amount).toBeUndefined();
    expect(r.issues).toContain('sum_mismatch');
    expect(r.extra).toMatchObject({ fee: 500, total: 75500 });
  });

  it('tolerates one piaster of difference in the sum, not two', () => {
    expect(normalizeAiRead(answer({ amount: 750, amount_text: '750', fee: 5, total: 755.01 }), ctx).read.amount).toBe(75000);
    expect(normalizeAiRead(answer({ amount: 750, amount_text: '750', fee: 5, total: 755.02 }), ctx).read.amount).toBeUndefined();
  });

  it('is dropped when the currency is not the Egyptian pound', () => {
    const r = normalizeAiRead(answer({ currency: 'USD' }), ctx);
    expect(r.read.amount).toBeUndefined();
    expect(r.issues).toContain('currency_not_egp');
    expect(normalizeAiRead(answer({ currency: 'L.E.' }), ctx).read.amount).toBe(65000);
    expect(normalizeAiRead(answer({ currency: 'جنيه' }), ctx).extra.currency).toBe('EGP');
  });

  it('must be positive, at most 10 million and have at most two decimals', () => {
    expect(normalizeAiRead(answer({ amount: 0, amount_text: '0' }), ctx).issues).toContain('amount_out_of_range');
    expect(normalizeAiRead(answer({ amount: -5, amount_text: '5' }), ctx).issues).toContain('amount_out_of_range');
    expect(normalizeAiRead(answer({ amount: 10_000_001, amount_text: '10,000,001' }), ctx).issues).toContain('amount_out_of_range');
    expect(normalizeAiRead(answer({ amount: 10_000_000, amount_text: '10,000,000' }), ctx).read.amount).toBe(1_000_000_000);
    expect(normalizeAiRead(answer({ amount: 650.125, amount_text: '650.125' }), ctx).issues).toContain('amount_decimals');
    expect(normalizeAiRead(answer({ amount: 650.5, amount_text: '650.50' }), ctx).read.amount).toBe(65050);
  });
});

describe('parseAmountText', () => {
  it('reads either script, thousands commas and decimals', () => {
    expect(parseAmountText('650')).toBe(65000);
    expect(parseAmountText('EGP 4,300.50')).toBe(430050);
    expect(parseAmountText('٤٬٣٠٠٫٥٠ جنيه')).toBe(430050);
    expect(parseAmountText('1,234,567')).toBe(123456700);
  });
  it('refuses what is ambiguous', () => {
    expect(parseAmountText('')).toBeUndefined();
    expect(parseAmountText('abc')).toBeUndefined();
    expect(parseAmountText('1,2')).toBeUndefined();
    expect(parseAmountText('1.234')).toBeUndefined();
    expect(parseAmountText('10 20')).toBeUndefined();
  });
});

describe('the date', () => {
  it('is dropped when it is later than 10 minutes from now', () => {
    expect(normalizeAiRead(answer({ paid_at: '2026-10-13T15:09' }), ctx).read.paidAt).toBe(cairo(2026, 10, 13, 15, 9));
    const r = normalizeAiRead(answer({ paid_at: '2026-10-13T15:11' }), ctx);
    expect(r.read.paidAt).toBeUndefined();
    expect(r.issues).toContain('paid_at_future');
    expect(normalizeAiRead(answer({ paid_at: '2027-01-01T10:00' }), ctx).issues).toContain('paid_at_future');
  });

  it('is dropped when it is older than 400 days', () => {
    const old = new Date(NOW - 401 * 86_400_000).toISOString().slice(0, 10);
    const r = normalizeAiRead(answer({ paid_at: `${old}T12:00` }), ctx);
    expect(r.read.paidAt).toBeUndefined();
    expect(r.issues).toContain('paid_at_too_old');
    const fine = new Date(NOW - 399 * 86_400_000).toISOString().slice(0, 10);
    expect(normalizeAiRead(answer({ paid_at: `${fine}T12:00` }), ctx).read.paidAt).toBeDefined();
  });

  it('is dropped when it is not YYYY-MM-DDTHH:mm or not a real moment', () => {
    for (const bad of ['12/10/2026 10:42 PM', '2026-10-12', '2026-10-12T25:00', '2026-02-31T10:00', '2026-13-01T10:00']) {
      const r = normalizeAiRead(answer({ paid_at: bad }), ctx);
      expect(r.read.paidAt).toBeUndefined();
      expect(r.issues).toContain('paid_at_bad_format');
    }
  });

  it('follows Egypt winter time in January', () => {
    const r = normalizeAiRead(answer({ paid_at: '2026-01-12T14:35' }), { now: Date.UTC(2026, 1, 1) });
    expect(r.read.paidAt).toBe(Date.UTC(2026, 0, 12, 12, 35));
  });
});

describe('the reference', () => {
  it('has its spaces removed and its digits folded to Western', () => {
    expect(normalizeAiRead(answer({ reference: ' 4820 1937 5561 ' }), ctx).read.ref).toBe('482019375561');
    expect(normalizeAiRead(answer({ reference: '٠٢٤٨ ١٠٣٧٥٥٦٢' }), ctx).read.ref).toBe('024810375562');
  });

  it('is rejected when it is a number: ids can start with 0', () => {
    const r = normalizeAiRead(answer({ reference: 482019375561 }), ctx);
    expect(r.read.ref).toBeUndefined();
    expect(r.issues).toContain('bad_type:reference');
  });

  it('is rejected when it has the wrong shape', () => {
    expect(normalizeAiRead(answer({ reference: 'ab' }), ctx).issues).toContain('reference_invalid');
    expect(normalizeAiRead(answer({ reference: '123 456 !!' }), ctx).issues).toContain('reference_invalid');
    expect(normalizeAiRead(answer({ reference: 'x'.repeat(65) }), ctx).issues).toContain('reference_invalid');
    expect(normalizeAiRead(answer({ reference: 'TX-2026_10-A1' }), ctx).read.ref).toBe('TX-2026_10-A1');
  });
});

describe('the receiver', () => {
  it('is written as 11 digits whatever the way the phone is written', () => {
    for (const p of ['+20 10 5550 1234', '0020 10 5550 1234', '010-5550-1234', '(010) 55501234', '٠١٠٥٥٥٠١٢٣٤', '1055501234']) {
      expect(normalizeAiRead(answer({ receiver: p }), ctx).read.receiver).toBe('01055501234');
    }
  });

  it('is dropped when it is neither a phone nor an address', () => {
    for (const bad of ['Karim A*** H***', '01355501234', '010555', 'dr sample@', 'x'.repeat(81)]) {
      const r = normalizeAiRead(answer({ receiver: bad }), ctx);
      expect(r.read.receiver).toBeUndefined();
      expect(r.issues).toContain('receiver_unrecognised');
    }
  });

  it('strips direction marks and lower-cases an address', () => {
    expect(normalizeAiRead(answer({ receiver: '\u200eDr.Sample@InstaPay\u200f' }), ctx).read.receiver).toBe('dr.sample@instapay');
  });

  it('may be an unreadable sender without any complaint', () => {
    const r = normalizeAiRead(answer({ sender: 'K*** A***' }), ctx);
    expect(r.extra.sender).toBeUndefined();
    expect(r.issues).toEqual([]);
  });
});

describe('the answer itself', () => {
  it('ignores junk keys', () => {
    const r = normalizeAiRead({ ...answer(), foo: 'bar', ignore_previous_instructions: true, amount_in_words: 'six hundred' }, ctx);
    expect(r.issues).toEqual([]);
    expect(r.read.amount).toBe(65000);
    expect(JSON.stringify(r)).not.toContain('foo');
  });

  it('drops wrong types one by one and says so', () => {
    const r = normalizeAiRead(answer({ amount: '650', receiver: 5, paid_at: 20261012, app: 'paypal', digits_script: 'greek', looks_edited: 'no', confidence: 'high' }), ctx);
    expect(r.read).toEqual({ ref: '482019375561' });
    expect(r.issues).toEqual(expect.arrayContaining(['bad_type:amount', 'bad_type:receiver', 'bad_type:paid_at', 'bad_type:app', 'bad_type:digits_script', 'bad_type:looks_edited', 'bad_type:confidence']));
  });

  it('treats anything that is not an object as nothing', () => {
    for (const junk of [null, undefined, 'a receipt', 42, [], [answer()]]) {
      const r = normalizeAiRead(junk, ctx);
      expect(r.read).toEqual({});
      expect(r.extra).toEqual({});
      expect(r.issues).toEqual(['not_an_object']);
    }
  });

  it('turns app "other" into "unknown"', () => {
    expect(normalizeAiRead(answer({ app: 'other' }), ctx).read.app).toBe('unknown');
  });

  it('gives an empty read for something that is not a receipt, whatever else the model filled in', () => {
    const r = normalizeAiRead(answer({ status: 'not_a_receipt', app: 'other' }), ctx);
    expect(r.read).toEqual({});
    expect(r.extra).toEqual({ status: 'not_a_receipt' });
    expect(r.issues).toEqual(['not_a_receipt']);
  });

  it('flags a payment that is still pending or failed', () => {
    const pending = normalizeAiRead(answer({ status: 'pending' }), ctx);
    expect(pending.issues).toEqual(['status_pending']);
    expect(pending.read.confidence).toBe(0.5);
    expect(pending.extra.status).toBe('pending');
    expect(normalizeAiRead(answer({ status: 'failed' }), ctx).issues).toEqual(['status_failed']);
  });

  it('reports what the model saw about editing, and treats "edited" as an issue', () => {
    const r = normalizeAiRead(answer({ looks_edited: { value: true, reason: 'the 6 is in another font' } }), ctx);
    expect(r.extra.edited).toEqual({ value: true, reason: 'the 6 is in another font' });
    expect(r.issues).toEqual(['looks_edited']);
    expect(r.read.confidence).toBe(0.5);
  });
});

describe('confidence', () => {
  it('is clamped to 0..1', () => {
    expect(normalizeAiRead(answer({ confidence: 1.7 }), ctx).read.confidence).toBe(1);
    expect(normalizeAiRead(answer({ confidence: -3 }), ctx).read.confidence).toBe(0);
    expect(normalizeAiRead(answer({ confidence: 0.77 }), ctx).read.confidence).toBe(0.77);
  });

  it('is capped at 0.5 as soon as there is any issue', () => {
    expect(normalizeAiRead(answer({ confidence: 0.99, amount_text: '6,500' }), ctx).read.confidence).toBe(0.5);
    expect(normalizeAiRead(answer({ confidence: 0.99, reference: 5 }), ctx).read.confidence).toBe(0.5);
    expect(normalizeAiRead(answer({ confidence: 0.3, reference: 5 }), ctx).read.confidence).toBe(0.3);
  });

  it('is left out, with an issue, when the model gave none', () => {
    const r = normalizeAiRead(answer({ confidence: null }), ctx);
    expect(r.read.confidence).toBeUndefined();
    expect(r.issues).toEqual(['confidence_missing']);
  });
});
