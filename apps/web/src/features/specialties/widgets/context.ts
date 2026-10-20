/**
 * What the engine knows about the case a reading is made for, beyond the tool's own data:
 *   - the patient's sex and age (taken from the case's patient details), which pick the right norm;
 *   - a way to read a value from ANOTHER tool of the same case (given by the registry, see `registry.ts`).
 * Pure: no React, no storage. Everything here is optional, so a reading made without a context behaves exactly as before.
 */
import { userTimeZone } from '@/lib/dates';
import { daysBetweenDateOnly, isDateOnly, localDay } from '@casecapture/shared';
import type { L10n, Lang, Norm, NormRule, NormTable, NormValue } from './schema';

export type Sex = 'male' | 'female';

/** The facts about the patient that a norm may depend on. Anything not known is left out (never guessed). */
export interface PatientInfo {
  sex?: Sex;
  /** Age in years (a fraction for babies and young children). */
  ageYears?: number;
}

/** What a typed dependency may read. */
export type InputType = 'number' | 'choice' | 'multi' | 'text' | 'teeth' | 'toothChart' | 'band';

/** A value another tool hands over, or `undefined` when it is missing (not entered, not there, or of the wrong type). */
export type ExternalReader = (tool: string, key: string) => unknown;

/**
 * A graded number of another tool, with the side of its norm it falls on (an input of type `band`). The norm and its limits belong to the
 * SOURCE tool (as the dentist's template shapes them), so a tool that reads it can never disagree with the form of the tool it comes from.
 */
export interface BandReading {
  value: number;
  /** Below, inside or above the norm of the source field. */
  at: 'low' | 'normal' | 'high';
  /** The wording of the source field's own band for this value ("Skeletal Class II"), when it has one. */
  label?: L10n;
  /** Short name of the source field ("ANB") and its value with the unit ("6°"), for a reason line. */
  abbr?: string;
  display: L10n;
}

/** Reads a graded number of another tool. Missing, or not graded (no norm for this patient) = `undefined`. */
export type ExternalBandReader = (tool: string, key: string) => BandReading | undefined;

export interface ReadContext {
  patient?: PatientInfo;
  /** Reads a value of another tool of the same case. Missing = `undefined`. */
  external?: ExternalReader;
  /** Reads a graded number of another tool (inputs of type `band`). Missing = `undefined`. */
  externalBand?: ExternalBandReader;
}

/* ---------------------------------------------------------------- patient */

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXT_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';
const westernDigits = (s: string) =>
  s.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d))).replace(/[۰-۹]/g, (d) => String(EXT_ARABIC_INDIC.indexOf(d)));

/** "Male", "female", "M", "ذكر", "أنثى" → a sex; anything else (empty, "other") → undefined. */
export function sexOf(raw: string | undefined | null): Sex | undefined {
  const s = (raw ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (/^(m|male|man|boy|ذكر|ولد)$/.test(s)) return 'male';
  if (/^(f|female|woman|girl|أنثى|انثى|بنت)$/.test(s)) return 'female';
  return undefined;
}

/** "27", "27 years", "27y", "٢٧", "6 months", "18 mo" → years. Anything else → undefined. */
export function ageFromText(raw: string | undefined | null): number | undefined {
  const s = westernDigits((raw ?? '').trim().toLowerCase()).replace(/٫/g, '.');
  const m = /^(\d+(?:[.,]\d+)?)\s*(months?|mos?|m|أشهر|شهر|شهور)?\b/.exec(s);
  if (!m) return undefined;
  const n = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 130) return undefined;
  return m[2] ? n / 12 : n;
}

/** A date of birth written as 2001-04-02, or day-first with a 4-digit year (13/04/2001). An ambiguous one (04/02/2001) is not guessed. */
export function ageFromDob(raw: string | undefined | null, now: Date): number | undefined {
  const s = westernDigits((raw ?? '').trim());
  let y: number, mo: number, d: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (iso) {
    y = Number(iso[1]);
    mo = Number(iso[2]);
    d = Number(iso[3]);
  } else if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    // both readings possible: do not guess
    if (a <= 12 && b <= 12 && a !== b) return undefined;
    y = Number(dmy[3]);
    if (a > 12) {
      d = a;
      mo = b;
    } else {
      d = b > 12 ? b : a;
      mo = b > 12 ? a : b;
    }
  } else return undefined;
  // Calendar maths on two dates (no time zone): the date of birth against the dentist's today.
  const born = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (!isDateOnly(born)) return undefined;
  const days = daysBetweenDateOnly(born, localDay(now.getTime(), userTimeZone()));
  const years = days / 365.2425;
  return years >= 0 && years <= 130 ? years : undefined;
}

/** What the case's patient details say about sex and age. The typed age wins over the date of birth. */
export function patientInfoOf(p: { gender?: string; age?: string; dob?: string } | undefined | null, now: Date = new Date()): PatientInfo {
  if (!p) return {};
  const out: PatientInfo = {};
  const sex = sexOf(p.gender);
  if (sex) out.sex = sex;
  const age = ageFromText(p.age) ?? ageFromDob(p.dob, now);
  if (age !== undefined) out.ageYears = age;
  return out;
}

/* ---------------------------------------------------------------- norms by sex / age */

export const isNormTable = (n: Norm | undefined): n is NormTable => !!n && 'general' in n;

const SEX_WORDS: Record<Sex, L10n> = { male: { en: 'male', ar: 'ذكور' }, female: { en: 'female', ar: 'إناث' } };

function ageWords(r: NormRule, lang: Lang): string {
  const from = r.ageFrom;
  const to = r.ageTo;
  const yrs = lang === 'ar' ? 'سنة' : 'years';
  if (from !== undefined && to !== undefined) return `${from}–${to} ${yrs}`;
  if (from !== undefined) return lang === 'ar' ? `${from} سنة فما فوق` : `${from}+ ${yrs}`;
  if (to !== undefined) return lang === 'ar' ? `أقل من ${to} سنة` : `under ${to} ${yrs}`;
  return '';
}

/** "male, 12–15 years": what a rule is for, in both languages (used when the rule has no label of its own). */
export function ruleLabel(r: NormRule): L10n {
  if (r.label) return r.label;
  const part = (lang: Lang) => [r.sex ? SEX_WORDS[r.sex][lang] : '', ageWords(r, lang)].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
  return { en: part('en'), ar: part('ar') };
}

const ruleFits = (r: NormRule, p: PatientInfo | undefined): boolean => {
  if (r.sex && r.sex !== p?.sex) return false;
  if (r.ageFrom !== undefined || r.ageTo !== undefined) {
    const age = p?.ageYears;
    if (age === undefined) return false;
    if (r.ageFrom !== undefined && age < r.ageFrom) return false;
    if (r.ageTo !== undefined && age >= r.ageTo) return false;
  }
  return true;
};

export interface ResolvedNorm {
  /** The norm to compare with; undefined when the field has none. */
  norm?: NormValue;
  /**
   * `fixed`: one norm for everybody. `matched`: a rule of a sex/age lookup fitted this patient.
   * `general`: the field has a sex/age lookup but the patient's details did not match a rule, so the general norm was used.
   */
  basis: 'fixed' | 'matched' | 'general';
  /** What the matched rule is for ("male, 12–15 years"). */
  label?: L10n;
}

/** The norm of one reading: a plain norm as it is, or the first rule of a sex/age lookup that fits the patient, else the general one. */
export function resolveNorm(norm: Norm | undefined, patient?: PatientInfo): ResolvedNorm {
  if (!norm) return { basis: 'fixed' };
  if (!isNormTable(norm)) return { norm, basis: 'fixed' };
  if (norm.adultFrom !== undefined) {
    const age = patient?.ageYears;
    if (age === undefined || age < norm.adultFrom) return { basis: 'fixed' }; // adult-only norms: a growing (or unknown-age) patient is recorded without one
  }
  const hit = norm.rules.find((r) => ruleFits(r, patient));
  return hit ? { norm: hit.norm, basis: 'matched', label: ruleLabel(hit) } : { norm: norm.general, basis: 'general' };
}
