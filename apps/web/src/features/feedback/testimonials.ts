import { PORTFOLIO_TESTIMONIALS_MAX, PORTFOLIO_TESTIMONIAL_MAX, isRealTime, localMonth, type PortfolioTestimonialDto, type PortfolioTestimonialInput } from '@casecapture/shared';
import type { Patient } from '@/domain/types';
import { leaksPatient } from '@/features/portfolio/build';
import type { AnswerView } from '@/features/patientPage/retention/answers';
import { userTimeZone } from '@/lib/dates';

/**
 * THE PATIENTS' OWN WORDS ON THE PUBLIC PAGE. Only a note whose patient ticked "the doctor may show my words on their public page, without my name" (the tick travels inside the locked answer) can be chosen. The
 * dentist may SHORTEN it (keep one stretch of the words, as they were written) and never rewrite it; it must not say the patient's name, phone or file number; it is at most 280 characters; and it carries a month and a
 * year, never a day. Worked out on this device; the server stores what it is given, readable, until the dentist takes it down.
 */

/** A note the patient allowed to be shown (and that a real moment stands behind). */
export interface Candidate {
  /** The id of the stored answer (the view's newest row): the key the server keeps it under. */
  sourceId: string;
  /** Every stored row this view stands for (an older note of the same visit that was replaced). */
  ids: string[];
  pageId: string;
  caseId: string;
  stars: number;
  /** The patient's words exactly as they wrote them. */
  original: string;
  at: number;
  visit: number | null;
}

export function candidatesOf(rows: readonly AnswerView[]): Candidate[] {
  const out: Candidate[] = [];
  for (const r of rows) {
    if (r.kind !== 'rating' || r.share !== true || !r.note || r.rating === undefined || !isRealTime(r.createdAt)) continue;
    out.push({ sourceId: r.id, ids: r.ids, pageId: r.pageId, caseId: r.caseId, stars: r.rating, original: r.note, at: r.createdAt, visit: r.visit });
  }
  return out.sort((a, b) => b.at - a.at);
}

const EDGE = /^[\s"'“”‘’«»(),.;:!?،؛؟…\-–—]+|[\s"'“”‘’«»(),.;:!?،؛؟…\-–—]+$/gu;
/** A word for comparing only: no quotes or punctuation at its edges, lower case. */
const core = (w: string): string => w.replace(EDGE, '').toLowerCase();
const wordsOf = (text: string): string[] => text.split(/\s+/u).map(core).filter(Boolean);

/** Remove the "…" or "..." the dentist may put where words were cut at the start or the end. */
const stripCuts = (text: string): string => text.replace(/^\s*(?:…|\.{3})\s*/u, '').replace(/\s*(?:…|\.{3})\s*$/u, '').trim();

/**
 * Is `edited` the original, or ONE stretch of its words (cut at the start and / or the end)? Words are compared without quotes, punctuation and capital letters at their edges, so a cut sentence can end with a full stop.
 * Words in another order, a word added, a word dropped from the middle (which could turn "not good" into "good"), or two stretches joined are all refused.
 */
export function isShortening(original: string, edited: string): boolean {
  const o = wordsOf(original);
  const e = wordsOf(stripCuts(edited));
  if (e.length === 0 || e.length > o.length) return false;
  for (let start = 0; start + e.length <= o.length; start++) {
    if (e.every((w, i) => o[start + i] === w)) return true;
  }
  return false;
}

export type TextProblem = 'empty' | 'too_long' | 'not_shortening' | 'patient_named';

/** Why `text` cannot be shown, or null when it can. */
export function textProblem(original: string, text: string, patient: Pick<Patient, 'name' | 'phone' | 'fileNo' | 'dob' | 'age'>): TextProblem | null {
  const t = text.trim();
  if (!t) return 'empty';
  if (t.length > PORTFOLIO_TESTIMONIAL_MAX) return 'too_long';
  if (t !== original.trim() && !isShortening(original, t)) return 'not_shortening';
  if (leaksPatient(t, patient)) return 'patient_named';
  return null;
}

/** The text a note starts with when the dentist picks it: all of it when it fits, else its first stretch up to the limit, cut at a word, with a "…" at the end. */
export function startingText(original: string): string {
  const t = original.trim();
  if (t.length <= PORTFOLIO_TESTIMONIAL_MAX) return t;
  const cut = t.slice(0, PORTFOLIO_TESTIMONIAL_MAX - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > 40 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

/** `YYYY-MM` of a moment in the dentist's own time zone (a month and a year are all the public page ever shows). */
export const monthOf = (ms: number, tz: string = userTimeZone()): string => localMonth(ms, tz);

/**
 * What to keep of the comments already on the public page. A comment whose source note is still here but is no longer allowed (the patient answered again without the tick) is taken down; one whose source is gone
 * (the answer expired, another device holds it) stays, because the patient allowed it when it was chosen. Returns the new list, or null when nothing needs to change.
 */
export function reconcile(published: readonly PortfolioTestimonialDto[], rows: readonly AnswerView[]): PortfolioTestimonialInput[] | null {
  const kept: PortfolioTestimonialInput[] = [];
  for (const p of published) {
    const view = rows.find((r) => r.id === p.sourceId || r.ids.includes(p.sourceId));
    const withdrawn = !!view && view.kind === 'rating' && view.share !== true;
    if (!withdrawn) kept.push({ sourceId: p.sourceId, text: p.text, month: p.month });
  }
  return kept.length === published.length ? null : kept;
}

export const toInput = (t: PortfolioTestimonialDto): PortfolioTestimonialInput => ({ sourceId: t.sourceId, text: t.text, month: t.month });
export { PORTFOLIO_TESTIMONIALS_MAX, PORTFOLIO_TESTIMONIAL_MAX };
