import type { AftercareKind } from './types';

/**
 * What a treatment step IS, for the patient page's plain words ("Your next step and why it matters") and for the care after a step ("Care after your tooth removal"). A step is found by the words of its chip,
 * in English or in Arabic, as the dentist typed it or as the patient wording writes it. A step that fits nothing is `generic`, which has calm words of its own: a wrong guess is never shown.
 * Pure and small on purpose: the table of words per kind is `patientText.ts`.
 */

export const STEP_KINDS = ['elastics', 'wire', 'bonding', 'debond', 'retainer', 'extraction', 'implant', 'rootcanal', 'crown', 'filling', 'cleaning', 'impression', 'graft', 'whitening', 'checkup', 'generic'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** In the order tried: the first rule that matches wins, so the specific ones come first. */
const RULES: ReadonlyArray<readonly [StepKind, RegExp]> = [
  ['elastics', /elastic|مطاط|رباط\s*مطاطي/i],
  ['debond', /debond|remove (the )?(braces|brackets)|فك\s*(التقويم|الأسلاك)|إزالة\s*التقويم/i],
  ['retainer', /retainer|essix|hawley|مثبت|ريتينر/i],
  ['bonding', /\bbond(ing)?\b|bracket|place separators|fit bands|لصق|تركيب\s*التقويم|فواصل/i],
  ['wire', /wire|arch\s?wire|levelling|leveling|alignment|aligner|space closure|torque|coordinate|سلك|أسلاك|تسوية|تراص/i],
  ['rootcanal', /root canal|endodon|obturat|pulpectomy|pulpotomy|canal|shaping|working length|access cavity|rubber dam|عصب|قناة|جذر/i],
  ['extraction', /extract|exodont|removal of|remove (the )?(tooth|root|wisdom|third)|socket|surgical removal|impacted|خلع|قلع/i],
  ['implant', /implant|osteotomy|osseointegration|healing abutment|cover screw|زراعة|زرعة/i],
  ['graft', /graft|sinus lift|ridge split|membrane|GBR|ترقيع/i],
  ['crown', /crown|bridge|veneer|onlay|inlay|abutment|prosthe|denture|تاج|جسر|فينير|تركيبة/i],
  ['impression', /impression|scan|records|photographs|cbct|x-?ray|radiograph|try-?in|بصمة|أشعة|تصوير/i],
  ['filling', /filling|restor|composite|caries|حشو|ترميم|تسوس/i],
  ['cleaning', /scaling|polish|prophylaxis|clean|deep clean|root planing|curettage|تنظيف|تلميع|كشط/i],
  ['whitening', /whiten|bleach|تبييض/i],
  ['checkup', /check-?up|review|recall|maintenance|follow-?up|exam|مراجعة|فحص|متابعة/i],
];

/** The kind of a step from the words of its chip (and/or its patient wording). */
export function stepKindOf(...texts: ReadonlyArray<string | null | undefined>): StepKind {
  const text = texts.filter((t): t is string => typeof t === 'string' && t !== '').join(' · ');
  if (!text) return 'generic';
  for (const [kind, re] of RULES) if (re.test(text)) return kind;
  return 'generic';
}

/**
 * Does ticking this step mean the patient has care to do at home? A tooth removal (extraction), the placing of an implant, or a root canal that was cleaned or filled. A consultation, a planning
 * step and a later prosthetic step do not.
 */
const AFTERCARE_RULES: ReadonlyArray<readonly [AftercareKind, RegExp]> = [
  ['implant', /implant (placement|surgery|placed)|place implant|osteotomy|implant\s*placement|flap\s*\/\s*flapless|زراعة\s*(الزرعة|الأسنان)?|وضع\s*الزرعة/i],
  ['extraction', /extraction|extractions|surgical extraction|remov(al|e) of (the )?(tooth|root|wisdom|third|3rd)|socket debridement|tooth removal|خلع|قلع/i],
  ['rct', /obturation|root canal (treatment|filling)|canal (filling|shaping)|pulpectomy|pulpotomy|cleaning (&|and) shaping|rotary (niti )?shaping|working length|حشو\s*(العصب|القناة|الجذر)|علاج\s*(العصب|الجذر)/i],
];

export function aftercareKindOf(...texts: ReadonlyArray<string | null | undefined>): AftercareKind | null {
  const text = texts.filter((t): t is string => typeof t === 'string' && t !== '').join(' · ');
  if (!text) return null;
  // "Implant placement" is an implant step even though a later rule would read "placement"; a plain "Extractions" in an orthodontic plan counts as a tooth removal too.
  for (const [kind, re] of AFTERCARE_RULES) if (re.test(text)) return kind;
  return null;
}
