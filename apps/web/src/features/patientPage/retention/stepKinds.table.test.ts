import { describe, expect, it } from 'vitest';
import type { AftercareKind } from './types';
import { aftercareKindOf, matchesPositive, stepKindOf, type StepKind } from './stepKinds';

/**
 * Real step names, English and Arabic, with what each one is. The patient page gives care after a ticked step only for a real tooth removal, implant placement or root canal visit: a
 * step that says there is none ("Non-extraction"), that only plans or decides ("Implant planning"), or that is about something else ("Removal of attachments") never does.
 */
const AFTERCARE: ReadonlyArray<readonly [string, AftercareKind | null]> = [
  // ---- extraction: yes
  ['Extractions', 'extraction'],
  ['Extraction', 'extraction'],
  ['Extraction: 16', 'extraction'],
  ['Extraction of 14 and 24', 'extraction'],
  ['Surgical extraction', 'extraction'],
  ['Extract lower wisdom teeth', 'extraction'],
  ['Therapeutic extraction', 'extraction'],
  ['Removal of the tooth', 'extraction'],
  ['Tooth removal', 'extraction'],
  ['Socket debridement', 'extraction'],
  ['خلع', 'extraction'],
  ['خلع الضرس', 'extraction'],
  ['قلع ضرس العقل', 'extraction'],
  ['الخلع الجراحي', 'extraction'],
  ['خلع الأسنان المحددة لتوفير مساحة', 'extraction'],
  // ---- extraction: said not to be, or only talked about
  ['Non-extraction', null],
  ['Non extraction', null],
  ['No extraction needed', null],
  ['No extractions', null],
  ['Without extraction', null],
  ['No need for extraction', null],
  ['Extraction space closure', null],
  ['Space closure after extraction', null],
  ['Extraction decision', null],
  ['Extraction planning', null],
  ['Extraction consultation', null],
  ['Post-extraction review', null],
  ['Review after extraction', null],
  ['لا حاجة لخلع أي سن', null],
  ['بدون خلع', null],
  ['بدون قلع', null],
  ['عدم الخلع', null],
  ['استشارة خلع', null],
  ['مراجعة بعد الخلع', null],
  // ---- implant
  ['Implant placement', 'implant'],
  ['Implant surgery', 'implant'],
  ['Place implant 36', 'implant'],
  ['Osteotomy', 'implant'],
  ['زراعة الأسنان', 'implant'],
  ['وضع الزرعة', 'implant'],
  ['Implant planning', null],
  ['Implant consultation', null],
  ['Implant crown', null],
  ['Crown on implant', null],
  ['Implant impression', null],
  ['Implant abutment', null],
  ['تخطيط زراعة', null],
  ['تاج على زراعة', null],
  // ---- root canal
  ['Warm vertical / lateral obturation', 'rct'],
  ['Root canal treatment', 'rct'],
  ['Root canal filling', 'rct'],
  ['Pulpectomy', 'rct'],
  ['Cleaning and shaping', 'rct'],
  ['حشو العصب', 'rct'],
  ['علاج العصب', 'rct'],
  ['Root canal consultation', null],
  ['Root canal treatment planning', null],
  ['استشارة علاج العصب', null],
  // ---- nothing to do with surgery
  ['Consent', null],
  ['CBCT assessment', null],
  ['Deliver crown / bridge', null],
  ['Bond upper', null],
  ['Levelling & alignment', null],
  ['Removal of attachments', null],
  ['Removal of sutures', null],
  ['Impacted canine exposure', null],
  ['Scaling and root planing', null],
  ['تنظيف الجذور', null],
  ['Debond', null],
];

const KIND: ReadonlyArray<readonly [string, StepKind]> = [
  ['Class II elastics', 'elastics'],
  ['Levelling & alignment', 'wire'],
  ['Deliver retainers', 'retainer'],
  ['Debond', 'debond'],
  ['Implant placement', 'implant'],
  ['Warm vertical / lateral obturation', 'rootcanal'],
  ['Scaling and root planing', 'cleaning'],
  ['Root planing', 'cleaning'],
  ['تنظيف الجذور', 'cleaning'],
  ['خلع الضرس', 'extraction'],
  ['حشو العصب', 'rootcanal'],
  ['علاج العصب', 'rootcanal'],
  ['Extraction: 16', 'extraction'],
  ['Surgical removal of impacted wisdom', 'extraction'],
  ['Non-extraction', 'generic'],
  ['No extraction needed', 'generic'],
  ['لا حاجة لخلع أي سن', 'generic'],
  ['بدون قلع', 'generic'],
  ['Removal of attachments', 'generic'],
  ['Impacted canine exposure', 'generic'],
  ['Implant planning', 'generic'],
  ['Root canal consultation', 'generic'],
  ['Extraction space closure', 'wire'],
  ['something nobody wrote a rule for', 'generic'],
];

describe('the care after a step is read from its words, with the "no" and the "only planning" turned round', () => {
  it('has at least 60 real step names in the table', () => {
    expect(AFTERCARE.length).toBeGreaterThanOrEqual(60);
  });
  it.each(AFTERCARE)('%j -> %s', (text, kind) => {
    expect(aftercareKindOf(text)).toBe(kind);
  });
  it('reads the chip and the patient wording one at a time: a planning chip stays a planning chip', () => {
    expect(aftercareKindOf('Implant planning', 'Placing the implant in the bone')).toBeNull();
    expect(aftercareKindOf('Surgery', 'Extraction of the tooth')).toBe('extraction');
    expect(aftercareKindOf(null, undefined, '')).toBeNull();
  });
});

describe('what a step is', () => {
  it.each(KIND)('%j -> %s', (text, kind) => {
    expect(stepKindOf(text)).toBe(kind);
  });
});

describe('matchesPositive', () => {
  it('turns a word round only when the "no" is in the same part of the text', () => {
    expect(matchesPositive(/extraction/i, 'Non-extraction')).toBe(false);
    expect(matchesPositive(/extraction/i, 'No wire change · Extraction')).toBe(true);
    expect(matchesPositive(/extraction/i, 'Notes: extraction')).toBe(true);
    expect(matchesPositive(/extraction/i, 'Extraction, then no wire')).toBe(true);
  });
});
