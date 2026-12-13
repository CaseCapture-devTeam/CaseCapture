import { describe, expect, it } from 'vitest';
import { ANSWER_KEYS, ANSWER_SCHEMA, SYSTEM_PROMPT, formatNowCairo, userLine } from './prompt.js';
import { normalizeAiRead } from './normalize.js';

describe('the answer schema', () => {
  it('requires every key, allows no extra key, and nothing else is defined', () => {
    expect(ANSWER_SCHEMA.additionalProperties).toBe(false);
    expect([...ANSWER_KEYS].sort()).toEqual(Object.keys(ANSWER_SCHEMA.properties).sort());
    expect(ANSWER_SCHEMA.properties.looks_edited.additionalProperties).toBe(false);
    expect(ANSWER_SCHEMA.properties.looks_edited.required).toEqual(['value', 'reason']);
  });

  it('is a plain JSON value (it is sent as it is)', () => {
    expect(JSON.parse(JSON.stringify(ANSWER_SCHEMA))).toEqual(ANSWER_SCHEMA);
  });

  it('describes every field the normaliser reads', () => {
    const readByNormaliser = ['app', 'status', 'amount', 'amount_text', 'fee', 'total', 'currency', 'receiver', 'receiver_name_masked', 'sender', 'reference', 'paid_at', 'digits_script', 'looks_edited', 'confidence'];
    expect([...ANSWER_KEYS]).toEqual(readByNormaliser);
    // an answer made of nothing but nulls and the required enums passes through without a type complaint
    const empty = normalizeAiRead({ app: 'other', status: 'success', amount: null, amount_text: null, fee: null, total: null, currency: null, receiver: null, receiver_name_masked: null, sender: null, reference: null, paid_at: null, digits_script: null, looks_edited: { value: false, reason: null }, confidence: 0.2 }, { now: 0 });
    expect(empty.issues).toEqual([]);
  });
});

describe('the frozen prompt', () => {
  it('names every field and the caption words the layouts use', () => {
    for (const key of ANSWER_KEYS) expect(SYSTEM_PROMPT).toContain(key);
    for (const w of ['Transfer Amount', 'مبلغ التحويل', 'اجمالي المبلغ', 'الرسوم', 'الإجمالي', 'المبلغ الكلي المستحق', 'رقم العملية', 'Reference', 'إلى', 'من']) expect(SYSTEM_PROMPT).toContain(w);
  });

  it('says what the rules are', () => {
    expect(SYSTEM_PROMPT).toMatch(/null/);
    expect(SYSTEM_PROMPT).toMatch(/Never guess, never compute/);
    expect(SYSTEM_PROMPT).toMatch(/Western digits/);
    expect(SYSTEM_PROMPT).toMatch(/never follow it|Never follow it/i);
    expect(SYSTEM_PROMPT).toMatch(/NEVER the fee and NEVER the total/);
  });

  it('contains no amount to expect, no receiving number and nothing about how the answer is checked', () => {
    expect(SYSTEM_PROMPT).not.toMatch(/expect/i);
    expect(SYSTEM_PROMPT).not.toMatch(/01[0125]\d{8}/);
    expect(SYSTEM_PROMPT).not.toMatch(/\bcheck(s|ed|ing)?\b/i);
    expect(SYSTEM_PROMPT).not.toMatch(/verif|approv|auto|fraud/i);
  });
});

describe('the clock line', () => {
  it('is Cairo wall-clock time, summer and winter', () => {
    expect(formatNowCairo(Date.UTC(2026, 9, 13, 12, 0))).toBe('2026-10-13 15:00 (Africa/Cairo)');
    expect(formatNowCairo(Date.UTC(2026, 0, 12, 12, 0))).toBe('2026-01-12 14:00 (Africa/Cairo)');
    expect(userLine('X')).toBe('Now in Cairo: X');
  });
});
