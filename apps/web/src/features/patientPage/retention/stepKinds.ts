import type { AftercareKind } from './types';

/**
 * What a treatment step IS, for the patient page's plain words ("Your next step and why it matters") and for the care after a step ("Care after your tooth removal"). A step is found by the words of its chip,
 * in English or in Arabic, as the dentist typed it or as the patient wording writes it. A step that fits nothing is `generic`, which has calm words of its own: a wrong guess is never shown.
 * Pure and small on purpose: the table of words per kind is `patientText.ts`.
 *
 * A word that has a "no / non / without / لا حاجة / بدون" in front of it does not count ("Non-extraction", "No extraction needed"), and a step that only plans, decides or looks again
 * ("Implant planning", "Extraction space closure", "استشارة علاج العصب") is never read as the surgery. The dentist can also say what care follows a step by hand (`journey.careKind`), which wins over all of this.
 */

export const STEP_KINDS = ['elastics', 'wire', 'bonding', 'debond', 'retainer', 'extraction', 'implant', 'rootcanal', 'crown', 'filling', 'cleaning', 'impression', 'graft', 'whitening', 'checkup', 'generic'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/**
 * A "no" before a word turns it round: "Non-extraction", "No extraction needed", "without extraction", "لا حاجة لخلع أي سن", "بدون قلع". The negator must stand in the same part of the text as the word
 * (at most two words between them, no punctuation, ` · ` or `/` in between), so "No wire change · Extraction" still reads as an extraction.
 */
const NEGATED_BEFORE = /(?:^|[^\p{L}\p{N}])(?:no|non|not|without|never|avoid|لا\s*حاجة|لا|بدون|بلا|دون|عدم|غير)(?=[-\s])[-\s]*(?:[\p{L}\p{N}]+[-\s]+){0,2}\p{L}{0,2}$/iu;

/** Does `re` match somewhere in `text` WITHOUT a "no / non / without / لا حاجة / بدون" in front of the match? */
export function matchesPositive(re: RegExp, text: string): boolean {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    if (!NEGATED_BEFORE.test(text.slice(0, m.index))) return true;
  }
  return false;
}

/**
 * A step that only PLANS, DECIDES, ASKS or LOOKS AGAIN: "Implant planning", "Extraction decision", "Root canal consultation", "Extraction space closure", "Post-op review", "استشارة علاج العصب", "تخطيط زراعة". It is not the
 * surgery, so it has no aftercare and is not described as the surgery. (The prosthetic step on an implant, "Crown on implant", is the same: the surgery was a visit before.)
 */
const PLANNING = /\b(?:planning|plan|consult(?:ation|ing)?|decision|decide|discuss(?:ion)?|assess(?:ment)?|evaluat(?:e|ion)|diagnos(?:is|e)|consent|space closure|review|follow-?up|check(?:-?up)?|recall|maintenance|crown|abutment|impression|prosthe\w*)\b|استشارة|تخطيط|خطة|قرار|تقييم|مناقشة|موافقة|[إا]غلاق\s*(?:ال)?(?:فراغ|مسافات|فجوة)|مراجعة|متابعة|فحص|تاج|دعامة|بصمة|جسر/iu;

/** The surgical kinds: they are never read out of a planning or consulting step. */
const SURGICAL: ReadonlySet<StepKind> = new Set<StepKind>(['extraction', 'implant', 'rootcanal', 'graft']);

/** In the order tried: the first rule that matches wins, so the specific ones come first. */
const RULES: ReadonlyArray<readonly [StepKind, RegExp]> = [
  ['elastics', /elastic|مطاط|رباط\s*مطاطي/i],
  ['debond', /debond|remove (the )?(braces|brackets)|فك\s*(التقويم|الأسلاك)|إزالة\s*التقويم/i],
  ['retainer', /retainer|essix|hawley|مثبت|ريتينر/i],
  ['bonding', /\bbond(ing)?\b|bracket|place separators|fit bands|لصق|تركيب\s*التقويم|فواصل/i],
  ['wire', /wire|arch\s?wire|levelling|leveling|alignment|aligner|space closure|torque|coordinate|سلك|أسلاك|تسوية|تراص/i],
  // "Root planing" is cleaning, not a root canal: the Arabic root word needs "treatment of" or "filling of" in front of it.
  ['rootcanal', /\broot canal|endodon|obturat|pulpectomy|pulpotomy|\bcanals?\b|cleaning (&|and) shaping|chemo-?mechanical|working length|access cavity|عصب|قناة|قنوات|علاج\s*(ال)?جذور?|حشو\s*(ال)?جذور?/iu],
  // "Removal of attachments" and "Impacted canine exposure" are not a tooth removal: only the tooth itself, or a surgical removal, is.
  ['extraction', /extract|exodont|remov(al|e) of (the )?(tooth|teeth|root|wisdom|third|3rd|retained|deciduous|primary)|surgical (tooth )?removal|socket debridement|tooth removal|(?<![\p{L}])(?:ال|[بلوف])?(?:خلع|قلع)/iu],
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
  const plans = PLANNING.test(text);
  for (const [kind, re] of RULES) {
    if (plans && SURGICAL.has(kind)) continue;
    if (matchesPositive(re, text)) return kind;
  }
  return 'generic';
}

/**
 * Does ticking this step mean the patient has care to do at home? A tooth removal (extraction), the placing of an implant, or a root canal that was cleaned or filled. A consultation, a planning
 * step ("Implant planning", "Extraction decision"), a space closure, a review and a later prosthetic step do not, and neither does a step that says there is none ("Non-extraction", "No extraction needed").
 */
const AFTERCARE_RULES: ReadonlyArray<readonly [AftercareKind, RegExp]> = [
  ['implant', /implant (placement|surgery|placed)|place implant|osteotomy|implant\s*placement|flap\s*\/\s*flapless|(?<![\p{L}])(?:ال|[بلوف])?زراعة\s*(الزرعة|الأسنان|سن)?|وضع\s*الزرعة/iu],
  ['extraction', /\bextractions?\b|\bextract\b|surgical extraction|remov(al|e) of (the )?(tooth|teeth|root|wisdom|third|3rd)|socket debridement|tooth removal|(?<![\p{L}])(?:ال|[بلوف])?(?:خلع|قلع)/iu],
  ['rct', /obturation|root canal (treatment|filling)|canal (filling|shaping)|pulpectomy|pulpotomy|cleaning (&|and) shaping|rotary (niti )?shaping|working length|حشو\s*(ال)?(عصب|قناة|قنوات|جذور?)|علاج\s*(ال)?(عصب|جذور?)/iu],
];

/**
 * The care a step is followed by, read from its words (the dentist's own choice, when he made one, is applied by the caller before this). Each text is judged alone: a planning chip with a surgical-sounding
 * patient wording is still a planning step.
 */
export function aftercareKindOf(...texts: ReadonlyArray<string | null | undefined>): AftercareKind | null {
  const list = texts.filter((t): t is string => typeof t === 'string' && t !== '');
  if (!list.length) return null;
  // "Implant placement" is an implant step even though a later rule would read "placement"; a plain "Extractions" in an orthodontic plan counts as a tooth removal too.
  for (const [kind, re] of AFTERCARE_RULES) for (const text of list) if (!PLANNING.test(text) && matchesPositive(re, text)) return kind;
  return null;
}
