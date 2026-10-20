/**
 * Pure parser for the patient details printed on an X-ray, a card, a report or typed text (name, date of birth, age, sex, file
 * number). English and Arabic, no browser APIs.
 *
 * Two doors:
 *  - text with labels ("Name: ...", "DOB 12/03/1985"): {@link parsePatientCandidates} (used for pasted text);
 *  - the building blocks the geometry readers use: the label tables ({@link LABEL_PHRASES}), and one validator per field
 *    ({@link patientValidators}) that says "does this run of words look like a name / a date / an age / a sex / an id", cleaned.
 *    `reader/kv.ts` finds the label and the value by position; these validators judge the value; `photos/overlay.ts` finds the
 *    unlabelled stamps of X-ray machines.
 *
 * The result is a list of CANDIDATES (value + confidence 0-100 + flags). Candidates from several passes are combined by the
 * caller (see {@link mergeCandidates} and `photos/ocr.ts`).
 */
import { userTimeZone } from '@/lib/dates';
import { localDay } from '@casecapture/shared';
import type { Patient } from '@/domain/types';
import type { KvValidated, KvValidator, LabelSpec } from '../reader/kv';
import type { OcrLine } from './ocrSession';

export type PatientField = 'name' | 'age' | 'dob' | 'gender' | 'fileNo';
export const PATIENT_FIELDS: PatientField[] = ['name', 'age', 'dob', 'gender', 'fileNo'];

export type CandidateFlag =
  /** Day and month could be swapped (both 12 or less); the clinic's day-first habit was assumed. */
  | 'ambiguous-date'
  /** The value had no label in front of it (found by its shape only). */
  | 'unlabelled'
  /** The year had two digits; the century was guessed. */
  | 'two-digit-year'
  /** Worked out from another value (the age from the date of birth). */
  | 'derived'
  /** Two things the picture says do not agree (the printed age and the date of birth, or two different names). */
  | 'conflict';

export interface PatientCandidate {
  field: PatientField;
  value: string;
  /** 0-100: the reader's own certainty about those characters, lowered for guesses. */
  confidence: number;
  flags: CandidateFlag[];
  /** Other readings of the same characters (an ambiguous date read the other way round). */
  alt?: string[];
  /** Where the value sits in the parsed text (characters), when the parser knows. */
  span?: { start: number; end: number };
}

export interface PatientReading {
  patient: Partial<Pick<Patient, PatientField>>;
  confidence: Partial<Record<PatientField, number>>;
  flags: Partial<Record<PatientField, CandidateFlag[]>>;
}

export type DateOrder = 'dmy' | 'mdy';

export interface ParseOptions {
  /** Ambiguous dates (03/04/1990) are read day-first unless this is false. Default true (the clinic's habit). */
  dayFirst?: boolean;
  /** The order the page itself showed (see {@link learnDateOrder}); wins over `dayFirst`. */
  dateOrder?: DateOrder | null;
  /** "Today" (tests pin it). */
  now?: Date;
}

/** Confidence given to text that came without any reader confidence (plain strings). */
const NEUTRAL = 80;
const UNLABELLED_CAP = 60;

// ---------------------------------------------------------------------------------------------------------------------
// Text with a confidence per character

export interface ConfText {
  text: string;
  conf: number[];
}

const DIRECTION_MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;

/** Same-length cleanup: Arabic/Persian digits to ASCII, odd spaces and direction marks to a plain space. */
export function normalizeChars(s: string): string {
  return s
    .replace(DIRECTION_MARKS, ' ')
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\uff1a/g, ':')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/\r/g, '\n');
}

export function confTextOf(text: string, conf: number | number[] = NEUTRAL): ConfText {
  const t = normalizeChars(text);
  return { text: t, conf: Array.isArray(conf) ? conf : new Array<number>(t.length).fill(conf) };
}

function buildConfText(input: string | OcrLine[]): ConfText {
  if (typeof input === 'string') return confTextOf(input);
  let text = '';
  const conf: number[] = [];
  const push = (s: string, c: number) => {
    text += s;
    for (let i = 0; i < s.length; i++) conf.push(c);
  };
  input.forEach((line, li) => {
    if (li) push('\n', 100);
    if (line.words?.length) {
      line.words.forEach((w, wi) => {
        if (wi) push(' ', line.confidence);
        push(normalizeChars(w.text.replace(/\s+/g, ' ')), w.confidence);
      });
    } else {
      push(normalizeChars(line.text.replace(/\n/g, ' ')), line.confidence);
    }
  });
  return { text, conf };
}

export function spanConfidence(ct: ConfText, start: number, end: number): number {
  let sum = 0;
  let n = 0;
  for (let i = start; i < end && i < ct.text.length; i++) {
    if (/\s/.test(ct.text[i])) continue;
    sum += ct.conf[i];
    n++;
  }
  return n ? sum / n : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Labels (the tables are shared with reader/kv.ts, which matches them by position and tolerates reading slips)

export type LabelField = PatientField | 'otherDate' | 'other';

/**
 * Words that label a value, per field. A space stands for "optional space" and a dot for "optional dot", so "pat. id" also matches
 * "PatID" and "Pat ID". Latin entries are lower case. The first words listed are the most specific ones.
 */
export const LABEL_PHRASES: Record<LabelField, readonly string[]> = {
  name: [
    "patient's name", 'patient name', 'patient full name', 'pt. name', 'pat. name', 'p. name', 'full name', 'client name', 'name of patient', 'name', 'pn',
    "patient's", 'patient', 'pat.', 'pt', 'client',
    'اسم المريض', 'اسم الحالة', 'اسم العميل', 'الاسم', 'اسم', 'المريض', 'اسم الطفل',
  ],
  fileNo: [
    'patient id', 'patient no.', 'patient number', 'patient #', 'pat. id', 'pat. no.', 'p. id', 'pid', 'chart no.', 'chart number', 'chart #', 'chart id',
    'chart', 'file no.', 'file number', 'file #', 'file', 'case no.', 'case number', 'case id', 'mrn', 'id no.', 'id number', 'id #', 'id', 'reg. no.', 'record no.',
    'رقم الملف', 'رقم المريض', 'رقم الحالة', 'رقم التسجيل', 'كود المريض', 'الرقم', 'ملف رقم',
  ],
  dob: [
    'date of birth', 'birth date', 'birthdate', 'birth day', 'birthday', 'date born', 'd.o.b', 'dob', 'b. date', 'birth', 'born',
    'تاريخ الميلاد', 'تاريخ الولادة', 'الميلاد', 'الولادة', 'ميلاد', 'تاريخ ميلاد',
  ],
  age: ['age', 'العمر', 'السن', 'عمر'],
  gender: ['gender', 'sex', 'الجنس', 'النوع', 'جنس'],
  otherDate: [
    'examination date', 'examination time', 'exam date', 'exam time', 'study date', 'study time', 'scan date', 'scan time', 'acq. date', 'acquisition date',
    'exposure date', 'exposure time', 'image date', 'date taken', 'taken on', 'captured on', 'capture date', 'print date', 'printed on', 'printed', 'report date',
    'acquired on', 'acquired', 'created', 'visit date', 'date', 'time',
    'تاريخ الفحص', 'تاريخ الأشعة', 'التاريخ', 'تاريخ', 'الوقت', 'وقت',
  ],
  other: [
    'referring physician name', 'referring doctor name', 'referring physician', 'referring doctor', 'referring', 'physician name', 'doctor name', 'dr. name',
    'clinic name', 'hospital name', 'machine name', 'operator name', 'institution name', 'facility name', 'device name', 'physician', 'doctor', 'dr.', 'operator', 'clinic',
    'hospital', 'institution', 'facility', 'machine', 'device', 'station', 'dentist', 'radiologist', 'technician', 'phone', 'telephone', 'tel.', 'mobile', 'email',
    'e-mail', 'address', 'modality',
    'الطبيب', 'الدكتور', 'دكتور', 'العيادة', 'المستشفى', 'الفني', 'اسم الطبيب', 'اسم العيادة', 'رقم الهاتف', 'الهاتف', 'هاتف', 'موبايل', 'جوال', 'العنوان',
  ],
};

export const LABEL_FIELDS = Object.keys(LABEL_PHRASES) as LabelField[];

/** The same tables in the shape `reader/kv.ts` takes. */
export const PATIENT_LABEL_SPECS: LabelSpec[] = LABEL_FIELDS.map((field) => ({ field, phrases: LABEL_PHRASES[field] }));

/** Labels followed by digits ("ID12345", "Age34") are fine; for every other label a letter right after it means it is a longer word. */
const AFTER_LETTER_ONLY = new Set<LabelField>(['fileNo', 'age']);

const escapeRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function phraseSource(p: string): string {
  let out = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === ' ') out += '\\s*';
    else if (ch === '.') out += '\\.?' + (i < p.length - 1 && p[i + 1] !== ' ' ? '\\s?' : '');
    else if (ch === "'") out += "['’]?";
    else out += escapeRe(ch);
  }
  return out;
}

const NB = '(?<![\\p{L}\\p{N}])';
const NA = '(?![\\p{L}\\p{N}])';
const NA_LETTER = '(?![\\p{L}])';

const LABEL_REGEXES: Record<LabelField, string> = Object.fromEntries(
  LABEL_FIELDS.map((f) => [f, [...LABEL_PHRASES[f]].sort((a, b) => b.length - a.length).map(phraseSource).join('|')]),
) as Record<LabelField, string>;

interface LabelHit {
  field: LabelField;
  start: number;
  end: number;
}

function findLabels(text: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const field of LABEL_FIELDS) {
    const re = new RegExp(`${NB}(?:${LABEL_REGEXES[field]})${AFTER_LETTER_ONLY.has(field) ? NA_LETTER : NA}`, 'giu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      hits.push({ field, start: m.index, end: m.index + m[0].length });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: LabelHit[] = [];
  let lastEnd = -1;
  for (const h of hits) {
    if (h.start < lastEnd) continue;
    kept.push(h);
    lastEnd = h.end;
  }
  // "Doctor Name:", "Referring Name", "Clinic Name" label somebody else: not the patient's name.
  for (let i = 1; i < kept.length; i++) {
    const prev = kept[i - 1];
    if (kept[i].field === 'name' && prev.field === 'other' && /^[\s:.-]{0,3}$/.test(text.slice(prev.end, kept[i].start))) {
      kept[i] = { ...kept[i], field: 'other' };
    }
  }
  return kept;
}

interface Segment {
  start: number;
  end: number;
}

/** Ranges of text that belong to an "exam date" style label (Study Date: ..., Exposure time: ...): dates there are not birth dates. */
export function otherDateRanges(text: string): { start: number; end: number }[] {
  const labels = findLabels(text);
  const out: { start: number; end: number }[] = [];
  labels.forEach((l, i) => {
    if (l.field !== 'otherDate') return;
    const seg = segmentAfter(text, labels, i);
    if (seg) out.push(seg);
  });
  return out;
}

/** The text that belongs to a label: the rest of its line up to the next label, or the next line when the label ends its line. */
function segmentAfter(text: string, labels: LabelHit[], i: number): Segment | null {
  const lab = labels[i];
  const nl = text.indexOf('\n', lab.end);
  const lineEnd = nl < 0 ? text.length : nl;
  const next = labels.find((l, j) => j > i && l.start >= lab.end && l.start < lineEnd);
  let end = next ? next.start : lineEnd;
  let start = lab.end;
  const skip = /[\s:.\-=_–—|)\]]/;
  while (start < end && skip.test(text[start])) start++;
  if (start >= end && nl >= 0) {
    // Value on the following line.
    let ls = nl + 1;
    while (ls < text.length) {
      const e = text.indexOf('\n', ls);
      const le = e < 0 ? text.length : e;
      let s = ls;
      while (s < le && skip.test(text[s])) s++;
      if (s < le) {
        const firstLabel = labels.find((l) => l.start >= ls && l.start < le);
        if (firstLabel && firstLabel.start <= s) return null; // that line starts with a label of its own
        end = firstLabel ? firstLabel.start : le;
        start = s;
        return start < end ? { start, end } : null;
      }
      ls = le + 1;
    }
    return null;
  }
  return start < end ? { start, end } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Names

/** Machine and software makers: never a patient, labelled or not (whole words; a few long names also as fragments). */
const BRAND_WORDS = new Set(
  (
    'planmeca promax proline prolink proface romexis vatech reve3d ezdent carestream kodak trophy gendex sirona dentsply orthophos galileos schick soredex ' +
    'cranex scanora morita veraview newtom cefla owandy ricoh acteon x-mind xmind kavo myray hyperion orthoralix dolphin onyx onyxceph nemo nemoceph ezceph sidexis ' +
    'imax i-max pax cs8100 cs9300 dicom'
  ).split(/\s+/),
);
const BRAND_FRAGMENTS = ['planmeca', 'vatech', 'carestream', 'sirona', 'dentsply', 'promax', 'orthophos', 'veraview', 'romexis', 'dolphin', 'onyxceph'];

/** Words that belong to labels, titles and places: they cannot be an unlabelled name, and a labelled "name" made only of them is not one. */
const STRUCTURE_WORDS = new Set(
  (
    'clinic hospital center centre dental dentistry medical radiology imaging xray x-ray xrays panoramic pano opg ceph cephalometric cbct bitewing periapical ' +
    'lateral dob age sex gender male female id chart name patient pt doctor dr physician university dentist institute report record information info details form ' +
    'card sheet file number no date time birth born years year old orthodontic orthodontics ' +
    'عيادة مستشفى مركز الأسنان الاسنان أسنان اسنان أشعة اشعة مريض المريض الاسم تاريخ ذكر أنثى انثى العمر الجنس دكتور الدكتور الطبيب الميلاد'
  ).split(/\s+/),
);

/** Words that are machine settings or orientation marks and also real surnames (Green, Left): only a name made ONLY of them is refused. */
const AMBIGUOUS_WORDS = new Set(
  'green smart left right ap pa kv ma mas sec mode adult child standard normal size exposure dose program mgy dap cm2 view side full half auto manual high low'.split(
    /\s+/,
  ),
);

const TRAILING_STOP = new Set(['sex', 'gender', 'id', 'dob', 'age', 'male', 'female', 'years', 'yrs', 'year', 'old', 'dr', 'date', 'birth', 'born', 'ذكر', 'أنثى', 'انثى', 'العمر']);
const TITLES = /^(?:mr|mrs|ms|miss|dr|prof|mstr|master|السيد|السيدة|الآنسة|الدكتور|دكتور)\.?$/iu;
/** Lower-case in the middle of a name when the source wrote the whole name in capitals. */
const PARTICLES = new Set(['de', 'del', 'della', 'di', 'da', 'dos', 'das', 'du', 'la', 'le', 'van', 'von', 'der', 'den', 'ten', 'ter', 'bin', 'ibn', 'bint']);
const ROMAN = /^(?:II|III|IV|VI|VII|VIII|IX)$/;

const isLatin = (s: string) => /[A-Za-z]/.test(s);

function titleWord(w: string, index: number): string {
  if (!isLatin(w)) return w;
  const letters = w.replace(/[^A-Za-z]/g, '');
  if (/[a-z]/.test(letters) && /[A-Z]/.test(letters) && /^[A-Z]/.test(letters)) return w; // McDonald, DeLuca: already cased by a human
  if (letters.length > 1 && !/[a-z]/.test(letters) && /^(?:[A-Z]\.)+[A-Z]?\.?$/.test(w)) return w; // J.R.
  if (ROMAN.test(w)) return w;
  const lower = w.toLowerCase();
  if (index > 0 && PARTICLES.has(lower)) return lower;
  let out = lower.replace(/(^|[-'’.])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
  // MCDONALD -> McDonald (only the "Mc" prefix is safe to read from capitals alone)
  if (/^mc[a-z]{3,}$/.test(lower)) out = 'Mc' + out.charAt(2).toUpperCase() + out.slice(3);
  return out;
}

export interface NameOptions {
  /** The name came after a label. Machine, place and title words then reject it only when the whole name is made of them. Default true. */
  labelled?: boolean;
}

/** Turn the raw run of letters after a name label into a tidy name, or null if it is not a plausible patient name. */
export function cleanName(raw: string, options: NameOptions = {}): string | null {
  const labelled = options.labelled ?? true;
  let s = raw.replace(/[|_]+/g, ' ').trim();
  if (!s) return null;
  let middle = '';
  if (s.includes('^')) {
    // DICOM: Family^Given^Middle^Prefix^Suffix
    const parts = s.split('^').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      if (parts[2] && parts.length <= 3) middle = parts[2];
      s = [parts[1], middle, parts[0]].filter(Boolean).join(' ');
    } else s = parts[0] ?? '';
  } else if ((s.match(/,/g) ?? []).length === 1) {
    const [last, first] = s.split(',').map((p) => p.trim());
    s = last && first && last.split(/\s+/).length <= 3 && first.split(/\s+/).length <= 3 ? `${first} ${last}` : `${last} ${first}`;
  }
  let words = s.replace(/,/g, ' ').split(/\s+/).map((w) => w.replace(/^[.'’-]+|[-'’]+$/g, '')).filter(Boolean);
  // A sex letter or a label word that got glued to the end of the name.
  while (words.length > 1 && TRAILING_STOP.has(words[words.length - 1].toLowerCase())) words.pop();
  if (words.length >= 3 && /^[MFmf]$/.test(words[words.length - 1])) words.pop();
  const titled = words.length > 1 && TITLES.test(words[0]);
  if (titled && !labelled) return null; // "Dr. Ahmed Hassan" at the top of a picture is a doctor, not the patient
  if (titled) words = words.slice(1);
  if (!words.length || words.length > 6) return null;
  const lettersTotal = words.join('').replace(/[^\p{L}]/gu, '').length;
  if (lettersTotal < 3) return null;
  if (words.every((w) => w.replace(/\./g, '').length <= 1)) return null;
  const low = words.map((w) => w.toLowerCase().replace(/\./g, ''));
  if (low.some((w) => BRAND_WORDS.has(w) || BRAND_FRAGMENTS.some((f) => w.includes(f)))) return null;
  if (labelled) {
    if (low.every((w) => STRUCTURE_WORDS.has(w))) return null;
  } else {
    if (low.some((w) => STRUCTURE_WORDS.has(w))) return null;
    if (low.every((w) => AMBIGUOUS_WORDS.has(w) || STRUCTURE_WORDS.has(w))) return null;
  }
  return words.map((w, i) => titleWord(w, i)).join(' ');
}

const NAME_RUN = /^[\p{L}\p{M}][\p{L}\p{M}'’.\-^]*(?:[\s,^]+[\p{L}\p{M}][\p{L}\p{M}'’.\-^]*){0,6}/u;

function nameFromSegment(ct: ConfText, seg: Segment): { value: string; confidence: number } | null {
  const piece = ct.text.slice(seg.start, seg.end);
  const m = NAME_RUN.exec(piece);
  if (!m) return null;
  const value = cleanName(m[0]);
  if (!value) return null;
  let conf = spanConfidence(ct, seg.start, seg.start + m[0].length);
  if (!/\s/.test(value)) conf -= 12; // a single word is a weak name
  return { value, confidence: conf };
}

const NAME_DICOM = /(?<![\p{L}])[\p{Lu}][\p{L}'’-]+(?:\^[\p{L}'’.-]*){1,4}/gu;
const NAME_WORDS = "[\\p{L}][\\p{L}\\p{M}'’.\\-]+(?:,?\\s+[\\p{L}][\\p{L}\\p{M}'’.\\-]+){1,3}";
/** A name followed on the same line by an id, date, age, sex or a (M)/(F) marker. */
const NAME_BEFORE_DATA = new RegExp(
  `^[^\\p{L}\\n]{0,3}(${NAME_WORDS})[\\s,;|(\\[\\-]*(?=\\(?[MFmf]\\)?[\\s)]|\\d|id(?![\\p{L}])|dob(?![\\p{L}])|age(?![\\p{L}])|sex(?![\\p{L}]))`,
  'iu',
);
/** A line that is only a name (2-4 words): accepted near the top of the picture, where headers put it. */
const NAME_ALONE = new RegExp(`^[^\\p{L}\\n]{0,3}(${NAME_WORDS})\\s*$`, 'u');

function unlabelledName(ct: ConfText): { value: string; confidence: number; span: Segment } | null {
  // DICOM style Last^First is unmistakable even without a label.
  NAME_DICOM.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NAME_DICOM.exec(ct.text))) {
    const v = cleanName(m[0], { labelled: false });
    if (v) return { value: v, confidence: Math.min(spanConfidence(ct, m.index, m.index + m[0].length), 85), span: { start: m.index, end: m.index + m[0].length } };
  }
  let offset = 0;
  let seen = 0;
  for (const line of ct.text.split('\n')) {
    if (line.trim()) seen++;
    const before = NAME_BEFORE_DATA.exec(line);
    const alone = !before && seen <= 3 ? NAME_ALONE.exec(line) : null;
    const lm = before ?? alone;
    if (lm) {
      const v = cleanName(lm[1], { labelled: false });
      if (v && v.includes(' ')) {
        const s = offset + line.indexOf(lm[1]);
        return { value: v, confidence: Math.min(spanConfidence(ct, s, s + lm[1].length) * 0.7, alone ? 50 : UNLABELLED_CAP), span: { start: s, end: s + lm[1].length } };
      }
    }
    offset += line.length + 1;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dates

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const AR_MONTHS: Record<string, number> = {
  يناير: 1, فبراير: 2, مارس: 3, أبريل: 4, ابريل: 4, مايو: 5, يونيو: 6, يوليو: 7, أغسطس: 8, اغسطس: 8, سبتمبر: 9, أكتوبر: 10, اكتوبر: 10, نوفمبر: 11, ديسمبر: 12,
};

function monthOf(word: string): number | null {
  const w = word.toLowerCase();
  if (AR_MONTHS[word]) return AR_MONTHS[word];
  if (w === 'sept') return 9;
  if (w.length < 3) return null;
  const i = MONTH_NAMES.findIndex((n) => n.startsWith(w));
  return i < 0 ? null : i + 1;
}

export interface DateHit {
  start: number;
  end: number;
  d: number;
  m: number;
  y: number;
  ambiguous: boolean;
  twoDigitYear: boolean;
  /** The year was written with four digits or as a month name format (safe to use without a label). */
  explicitYear: boolean;
  /** Eight digits in a row (19900312): only believed after a birth label or inside a machine stamp. */
  compact?: boolean;
  /** Parts separated by blanks only (12 03 1990): only believed right after a birth label. */
  spaced?: boolean;
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validYmd = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);

/** Map letters an OCR engine confuses with digits, but only inside things that look like d/m/y dates (same length). */
export function fixDigitsInDates(text: string): string {
  return text.replace(/(?<![\p{L}])[0-9OoIl|]{1,4}(?:\s*[-/.]\s*[0-9OoIl|]{1,4}){2}(?![\p{L}\p{N}])/gu, (tok) => {
    if ((tok.match(/\d/g) ?? []).length < 3) return tok;
    return tok.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  });
}

/** Today on the dentist's own calendar (their time zone, summer time included), not the UTC date: at 01:00 on a birthday in Cairo it is already the birthday. */
function todayOf(now: Date): { y: number; m: number; d: number } {
  const day = localDay(now.getTime(), userTimeZone());
  return { y: Number(day.slice(0, 4)), m: Number(day.slice(5, 7)), d: Number(day.slice(8, 10)) };
}

function century(yy: number, now: Date, month: number, day: number): number {
  const y2000 = 2000 + yy;
  const today = todayOf(now);
  const future = y2000 > today.y || (y2000 === today.y && (month > today.m || (month === today.m && day > today.d)));
  return future ? 1900 + yy : y2000;
}

/**
 * Which way round the page writes ambiguous dates, learned from the dates that cannot be read two ways (03/25/2024 is month first,
 * 25/03/2024 day first). null when the page has none, or shows both orders.
 */
export function learnDateOrder(text: string): DateOrder | null {
  let dmy = 0;
  let mdy = 0;
  const t = fixDigitsInDates(normalizeChars(text));
  for (const m of t.matchAll(/(?<![\d])(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})(?![\d])/g)) {
    const a = +m[1];
    const b = +m[2];
    if (a > 12 && b <= 12) dmy++;
    else if (b > 12 && a <= 12) mdy++;
  }
  return dmy && !mdy ? 'dmy' : mdy && !dmy ? 'mdy' : null;
}

interface DateRules {
  dayFirst: boolean;
  /** The order is known from the page: nothing is ambiguous any more. */
  known: boolean;
  now: Date;
}

export function findDates(text: string, rules: DateRules): DateHit[] {
  const hits: DateHit[] = [];
  const taken = (s: number, e: number) => hits.some((h) => s < h.end && e > h.start);
  const add = (m: RegExpExecArray, h: Omit<DateHit, 'start' | 'end'>) => {
    const start = m.index;
    const end = m.index + m[0].length;
    if (!taken(start, end)) hits.push({ start, end, ...h });
  };
  let m: RegExpExecArray | null;

  // 1990-03-12, 1990/3/12, 1990.03.12
  const iso = /(?<![\d])(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})(?![\d])/g;
  while ((m = iso.exec(text))) {
    const y = +m[1];
    let [mo, d] = [+m[2], +m[3]];
    if (mo > 12 && d <= 12) [mo, d] = [d, mo];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous: false, twoDigitYear: false, explicitYear: true });
  }

  // 12/03/1990, 12-3-90, 12.03.1990
  const dmy = /(?<![\d])(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})(?![\d])/g;
  while ((m = dmy.exec(text))) {
    const a = +m[1];
    const b = +m[2];
    const twoDigitYear = m[3].length === 2;
    let d: number;
    let mo: number;
    let ambiguous = false;
    if (a > 12 && b <= 12) [d, mo] = [a, b];
    else if (b > 12 && a <= 12) [d, mo] = [b, a];
    else if (a > 12 && b > 12) continue;
    else if (a === b) [d, mo] = [a, b];
    else {
      ambiguous = !rules.known;
      [d, mo] = rules.dayFirst ? [a, b] : [b, a];
    }
    const y = twoDigitYear ? century(+m[3], rules.now, mo, d) : +m[3];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous, twoDigitYear, explicitYear: !twoDigitYear });
  }

  // 12 Mar 1990, 12-Mar-90, 12 March 1990, 12MAR1990, 12 مارس 1990
  const dMonY = /(?<![\d])(\d{1,2})(?:st|nd|rd|th)?[\s\-./,]*([\p{L}]{3,9})\.?[\s\-./,]*(\d{4}|\d{2})(?![\d])/gu;
  while ((m = dMonY.exec(text))) {
    const mo = monthOf(m[2]);
    if (!mo) continue;
    const d = +m[1];
    const two = m[3].length === 2;
    const y = two ? century(+m[3], rules.now, mo, d) : +m[3];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous: false, twoDigitYear: two, explicitYear: !two });
  }

  // Mar 12, 1990
  const monDY = /(?<![\p{L}])([\p{L}]{3,9})\.?[\s\-./]*(\d{1,2})(?:st|nd|rd|th)?[\s,.-]+(\d{4})(?![\d])/gu;
  while ((m = monDY.exec(text))) {
    const mo = monthOf(m[1]);
    if (!mo) continue;
    const d = +m[2];
    const y = +m[3];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous: false, twoDigitYear: false, explicitYear: true });
  }

  // 19900312 (a machine stamp; the year must be 1900-2099)
  const compact = /(?<![\d])((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?![\d])/g;
  while ((m = compact.exec(text))) {
    const y = +m[1];
    const mo = +m[2];
    const d = +m[3];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous: false, twoDigitYear: false, explicitYear: true, compact: true });
  }

  // 1990 03 12 and 12 03 1990 (blanks only; believed only right after a birth label)
  const isoSpaced = /(?<![\d])((?:19|20)\d{2})\s+(\d{1,2})\s+(\d{1,2})(?![\d])/g;
  while ((m = isoSpaced.exec(text))) {
    const y = +m[1];
    let [mo, d] = [+m[2], +m[3]];
    if (mo > 12 && d <= 12) [mo, d] = [d, mo];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous: false, twoDigitYear: false, explicitYear: true, spaced: true });
  }
  const dmySpaced = /(?<![\d])(\d{1,2})\s+(\d{1,2})\s+((?:19|20)\d{2})(?![\d])/g;
  while ((m = dmySpaced.exec(text))) {
    const a = +m[1];
    const b = +m[2];
    let d: number;
    let mo: number;
    let ambiguous = false;
    if (a > 12 && b <= 12) [d, mo] = [a, b];
    else if (b > 12 && a <= 12) [d, mo] = [b, a];
    else if (a > 12 && b > 12) continue;
    else if (a === b) [d, mo] = [a, b];
    else {
      ambiguous = !rules.known;
      [d, mo] = rules.dayFirst ? [a, b] : [b, a];
    }
    if (validYmd(+m[3], mo, d)) add(m, { y: +m[3], m: mo, d, ambiguous, twoDigitYear: false, explicitYear: true, spaced: true });
  }
  return hits.sort((a, b) => a.start - b.start);
}

export const fmtDob = (h: Pick<DateHit, 'd' | 'm' | 'y'>) => `${String(h.d).padStart(2, '0')}-${String(h.m).padStart(2, '0')}-${h.y}`;
/** The same day with day and month swapped, or null when that is not a date. */
const swapped = (h: DateHit): string | null => (h.d <= 12 && h.m <= 12 && h.d !== h.m ? fmtDob({ d: h.m, m: h.d, y: h.y }) : null);

function ageInYears(h: Pick<DateHit, 'd' | 'm' | 'y'>, now: Date): number {
  const today = todayOf(now);
  let a = today.y - h.y;
  const md = today.m * 100 + today.d;
  if (md < h.m * 100 + h.d) a--;
  return a;
}

export const plausibleBirth = (h: DateHit, now: Date) => {
  const age = ageInYears(h, now);
  return age >= 0 && age <= 115 && h.y >= 1900;
};

function rulesOf(options: ParseOptions, text: string): { rules: DateRules; now: Date; learned: DateOrder | null } {
  const now = options.now ?? new Date();
  const learned = options.dateOrder === undefined ? learnDateOrder(text) : options.dateOrder;
  const dayFirst = learned ? learned === 'dmy' : (options.dayFirst ?? true);
  return { rules: { dayFirst, known: !!learned, now }, now, learned };
}

/** Whole years (and months for babies) between a date of birth "DD-MM-YYYY" and today, formatted like the age field ("35 Y"). */
export function ageFromDob(dob: string, now: Date = new Date()): string | null {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dob);
  if (!m) return null;
  const h = { d: +m[1], m: +m[2], y: +m[3] };
  const years = ageInYears(h, now);
  if (years < 0 || years > 115) return null;
  if (years >= 2) return formatAge(years, null);
  const today = todayOf(now);
  const months = (today.y - h.y) * 12 + (today.m - h.m) - (today.d < h.d ? 1 : 0);
  return months >= 1 ? formatAge(null, months) : null;
}

/** Years in an age value ("34 Y", "8 Y 6 M" -> 8, "7 M" -> 0); null when it has no number of years. */
export function ageYearsOf(age: string): number | null {
  const y = /(\d{1,3})\s*Y/i.exec(age);
  if (y) return +y[1];
  return /(\d{1,3})\s*M/i.test(age) ? 0 : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Age, sex, id

const Y_UNIT = '(?:y\\.?\\s?o\\.?|y/o|yrs?\\.?|years?|yr|y|سنة|سنوات|سنه|عام|عاما)';
const M_UNIT = '(?:mos?\\.?|months?|m|شهر|أشهر|اشهر|شهور)';

export function formatAge(years: number | null, months: number | null): string {
  return [years !== null ? `${years} Y` : '', months !== null ? `${months} M` : ''].filter(Boolean).join(' ');
}

export function parseAgeText(s: string, labelled: boolean): { value: string; length: number } | null {
  // 8Y 6M / 8 years and 6 months
  const both = new RegExp(`^[^\\d\\p{L}]{0,2}(\\d{1,3})\\s*${Y_UNIT}\\s*(?:and\\s*|,\\s*)?(\\d{1,2})\\s*${M_UNIT}(?![\\p{L}])`, 'iu').exec(s);
  if (both && +both[1] <= 120 && +both[2] <= 11) return { value: formatAge(+both[1], +both[2]), length: both[0].length };
  const one = new RegExp(`^[^\\d\\p{L}]{0,2}(\\d{1,3})(?![\\d])\\s*(${Y_UNIT}|${M_UNIT})?(?![\\p{L}])`, 'iu').exec(s);
  if (!one) return null;
  const n = +one[1];
  const unit = one[2];
  if (!unit && !labelled) return null;
  if (/^\s*[/.-]\s?\d/.test(s.slice(one[0].length))) return null; // it is a date
  const isMonths = !!unit && new RegExp(`^${M_UNIT}$`, 'iu').test(unit) && !new RegExp(`^${Y_UNIT}$`, 'iu').test(unit);
  if (isMonths) return n >= 1 && n <= 60 ? { value: formatAge(null, n), length: one[0].length } : null;
  return n <= 120 ? { value: formatAge(n, null), length: one[0].length } : null;
}

export function genderOf(word: string): 'Male' | 'Female' | null {
  const w = word.toLowerCase();
  if (/^(?:f|female|woman|girl|[أاإ]نث[ىي]|امرأة|بنت|انثي)$/u.test(w)) return 'Female';
  if (/^(?:m|male|man|boy|ذكر|رجل|ولد)$/u.test(w)) return 'Male';
  return null;
}

const GENDER_WORDS = /(?<![\p{L}\p{N}])(female|male|ذكر|[أاإ]نث[ىي])(?![\p{L}\p{N}])|\(\s*([MF])\s*\)/giu;
/** A lone M or F counts as the sex only right next to an age or a date (or a sex label, which the label code handles). */
const BARE_SEX = /(?<![\p{L}\p{N}])([MF])(?![\p{L}\p{N}])/gu;
const AGE_OR_DATE_BEFORE = new RegExp(
  `(?:\\d{1,3}\\s*${Y_UNIT}|\\d{1,2}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{2,4}|\\d{4}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{1,2}|(?:19|20)\\d{6})[\\s/,;|\\-]*$`,
  'iu',
);
const AGE_OR_DATE_AFTER = new RegExp(
  `^[\\s/,;|\\-]*(?:\\d{1,3}\\s*${Y_UNIT}(?![\\p{L}])|\\d{1,2}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{2,4}|\\d{4}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{1,2}|(?:19|20)\\d{6})`,
  'iu',
);

/**
 * Is the lone M/F at `index` of `text` written next to an age or a date (on the same line)? Right after a name it is more likely
 * a middle initial (DOE^JOHN M 035Y) than the sex, unless an age or a date stands in between.
 */
export function bareSexIsAnchored(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const nl = text.indexOf('\n', index);
  const lineEnd = nl < 0 ? text.length : nl;
  const before = text.slice(lineStart, index);
  if (AGE_OR_DATE_BEFORE.test(before)) return true;
  return AGE_OR_DATE_AFTER.test(text.slice(index + 1, lineEnd)) && !/\p{L}{2,}[\s,]*$/u.test(before);
}

const ID_TOKEN = /^[^A-Za-z0-9]{0,2}([A-Za-z0-9][A-Za-z0-9\-_/]{2,23})(?![A-Za-z0-9])/;
/** "A - 77421" (the reader split the dash) */
const ID_SPLIT = /^[^A-Za-z0-9]{0,2}([A-Za-z]{1,4})\s*[-–—]\s*(\d{2,12})(?![A-Za-z0-9])/;

export function idFromSegment(piece: string): { value: string; length: number } | null {
  const sp = ID_SPLIT.exec(piece);
  if (sp) return { value: `${sp[1]}-${sp[2]}`, length: sp[0].length };
  const m = ID_TOKEN.exec(piece);
  if (!m) return null;
  const tok = m[1];
  if (!/\d/.test(tok)) return null;
  if (/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(tok)) return null; // a date
  return { value: tok, length: m[0].length };
}

// ---------------------------------------------------------------------------------------------------------------------
// Validators: "does this run of words, found next to a label, look like a ___"

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

const stripLead = (text: string, re: RegExp) => {
  const m = re.exec(text);
  return m ? m[0].length : 0;
};

/**
 * One validator per field, for text found next to a label. They accept trailing words they do not need (a run of words on a row
 * usually runs on into the next thing) and say how many characters they used. `quality` is 1 for a clean value and lower for a
 * weak one (a single-word name, a date that could be read two ways).
 */
export function patientValidators(options: ParseOptions = {}): Record<PatientField, KvValidator> {
  const now = options.now ?? new Date();
  return {
    name(text): KvValidated | null {
      const lead = stripLead(text, /^[^\p{L}\p{M}]+/u);
      const m = NAME_RUN.exec(text.slice(lead));
      if (!m) return null;
      const value = cleanName(m[0], { labelled: true });
      if (!value) return null;
      // one word is a weak name; letters of two scripts in one name are a reading slip
      const mixed = /\p{Script=Arabic}/u.test(value) && /[A-Za-z]/.test(value);
      return { value, quality: (/\s/.test(value) ? 1 : 0.78) * (mixed ? 0.55 : 1), length: lead + m[0].length };
    },
    dob(text): KvValidated | null {
      const t = fixDigitsInDates(text);
      const { rules } = rulesOf(options, t);
      const h = findDates(t, rules).find((d) => d.start <= 4);
      if (!h || !plausibleBirth(h, now)) return null;
      let quality = 1;
      const flags: string[] = [];
      if (h.ambiguous) {
        flags.push('ambiguous-date');
        quality *= 0.6;
      } else if (rules.known && h.d <= 12 && h.m <= 12 && h.d !== h.m) quality *= 0.92; // read the way the page's other dates are written
      if (h.twoDigitYear) {
        flags.push('two-digit-year');
        quality *= 0.85;
      }
      const alt = h.ambiguous ? swapped(h) : null;
      return { value: fmtDob(h), quality, flags, length: h.end, ...(alt ? { alt: [alt] } : {}) };
    },
    age(text): KvValidated | null {
      const a = parseAgeText(text, true);
      return a ? { value: a.value, quality: 1, length: a.length } : null;
    },
    gender(text): KvValidated | null {
      const w = /^[^\p{L}]{0,2}([\p{L}]+)/u.exec(text);
      const g = w ? genderOf(w[1]) : null;
      return g && w ? { value: g, quality: 1, length: w[0].length } : null;
    },
    fileNo(text): KvValidated | null {
      const id = idFromSegment(text);
      return id ? { value: id.value, quality: 1, length: id.length } : null;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Main entry points

/**
 * The shape-only finds (no label in front): a Last^First name, a name followed by data, a name line near the top, the oldest of
 * several dates, an age with a year unit, a written-out sex or a lone M/F next to an age or a date. Every one is flagged
 * 'unlabelled' and capped, and never replaces a labelled value. `have` names the fields a label already gave.
 */
export function unlabelledCandidates(ct: ConfText, have: ReadonlySet<PatientField>, options: ParseOptions = {}, otherDateRanges: Segment[] = []): PatientCandidate[] {
  const { rules, now } = rulesOf(options, ct.text);
  const dates = findDates(ct.text, rules);
  const out: PatientCandidate[] = [];

  if (!have.has('name')) {
    const n = unlabelledName(ct);
    if (n) out.push({ field: 'name', value: n.value, confidence: clamp(n.confidence), flags: ['unlabelled'], span: n.span });
  }

  if (!have.has('dob')) {
    const inOtherDate = (h: DateHit) => otherDateRanges.some((r) => h.start >= r.start && h.start < r.end && h.start - r.start <= 4);
    const pool = dates.filter((h) => h.explicitYear && !h.compact && !h.spaced && !inOtherDate(h) && plausibleBirth(h, now));
    const distinct = new Set(pool.map(fmtDob));
    const oldest = [...pool].sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d)[0];
    if (oldest) {
      const age = ageInYears(oldest, now);
      // One recent date is the exposure date. Of several dates the oldest is the birth date only when the others are clearly later.
      const second = [...pool].filter((h) => fmtDob(h) !== fmtDob(oldest)).sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d)[0];
      const spread = second ? second.y - oldest.y : 0;
      if ((distinct.size >= 2 && age >= 3 && spread >= 1) || age >= 18) {
        const flags: CandidateFlag[] = ['unlabelled'];
        let conf = spanConfidence(ct, oldest.start, oldest.end) * 0.6;
        if (oldest.ambiguous) {
          flags.push('ambiguous-date');
          conf *= 0.8;
        }
        const alt = oldest.ambiguous ? swapped(oldest) : null;
        out.push({ field: 'dob', value: fmtDob(oldest), confidence: clamp(Math.min(conf, UNLABELLED_CAP)), flags, span: { start: oldest.start, end: oldest.end }, ...(alt ? { alt: [alt] } : {}) });
      }
    }
  }

  if (!have.has('age')) {
    const re = new RegExp(`(?<![\\d.\\p{L}])(\\d{1,3})\\s*${Y_UNIT}(?![\\p{L}])`, 'giu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(ct.text))) {
      const a = parseAgeText(ct.text.slice(m.index), false);
      if (a && a.value.includes('Y')) {
        out.push({ field: 'age', value: a.value, confidence: clamp(Math.min(spanConfidence(ct, m.index, m.index + a.length) * 0.7, 65)), flags: ['unlabelled'], span: { start: m.index, end: m.index + a.length } });
        break;
      }
    }
  }

  if (!have.has('gender')) {
    GENDER_WORDS.lastIndex = 0;
    let m: RegExpExecArray | null;
    let found = false;
    while ((m = GENDER_WORDS.exec(ct.text))) {
      const g = genderOf(m[1] ?? m[2]);
      if (g) {
        out.push({ field: 'gender', value: g, confidence: clamp(Math.min(spanConfidence(ct, m.index, m.index + m[0].length) * 0.8, 70)), flags: ['unlabelled'], span: { start: m.index, end: m.index + m[0].length } });
        found = true;
        break;
      }
    }
    if (!found) {
      BARE_SEX.lastIndex = 0;
      while ((m = BARE_SEX.exec(ct.text))) {
        if (!bareSexIsAnchored(ct.text, m.index)) continue;
        const g = genderOf(m[1]);
        if (g) {
          out.push({ field: 'gender', value: g, confidence: clamp(Math.min(spanConfidence(ct, m.index, m.index + 1) * 0.7, 62)), flags: ['unlabelled'], span: { start: m.index, end: m.index + 1 } });
          break;
        }
      }
    }
  }
  return out;
}

export function parsePatientCandidates(input: string | OcrLine[], options: ParseOptions = {}): PatientCandidate[] {
  const ct0 = buildConfText(input);
  const ct: ConfText = { text: fixDigitsInDates(ct0.text), conf: ct0.conf };
  const { rules, now } = rulesOf(options, ct.text);
  const labels = findLabels(ct.text);
  const dates = findDates(ct.text, rules);

  const labelled: Partial<Record<PatientField, PatientCandidate>> = {};
  const consider = (c: PatientCandidate) => {
    const cur = labelled[c.field];
    if (!cur || c.confidence > cur.confidence) labelled[c.field] = c;
  };
  /** Ranges of text that belong to an "exam date" style label. */
  const otherDateRanges: Segment[] = [];

  labels.forEach((lab, i) => {
    const seg = segmentAfter(ct.text, labels, i);
    if (!seg) return;
    const piece = ct.text.slice(seg.start, seg.end);
    switch (lab.field) {
      case 'name': {
        const n = nameFromSegment(ct, seg);
        if (n) consider({ field: 'name', value: n.value, confidence: clamp(n.confidence), flags: [], span: seg });
        break;
      }
      case 'fileNo': {
        const id = idFromSegment(piece);
        if (id) {
          const s = seg.start + piece.indexOf(id.value.charAt(0));
          consider({ field: 'fileNo', value: id.value, confidence: clamp(spanConfidence(ct, seg.start, seg.start + id.length)), flags: [], span: { start: s, end: seg.start + id.length } });
        }
        break;
      }
      case 'dob': {
        const h = dates.find((d) => d.start >= seg.start && d.start < seg.end && d.start - seg.start <= 4);
        if (h && plausibleBirth(h, now)) {
          const flags: CandidateFlag[] = [];
          let conf = spanConfidence(ct, h.start, h.end);
          if (h.ambiguous) {
            flags.push('ambiguous-date');
            conf *= 0.6;
          } else if (rules.known && h.d <= 12 && h.m <= 12 && h.d !== h.m) conf *= 0.92;
          if (h.twoDigitYear) {
            flags.push('two-digit-year');
            conf *= 0.85;
          }
          const alt = h.ambiguous ? swapped(h) : null;
          consider({ field: 'dob', value: fmtDob(h), confidence: clamp(conf), flags, span: { start: h.start, end: h.end }, ...(alt ? { alt: [alt] } : {}) });
        }
        break;
      }
      case 'age': {
        const a = parseAgeText(piece, true);
        if (a) consider({ field: 'age', value: a.value, confidence: clamp(spanConfidence(ct, seg.start, seg.start + a.length)), flags: [], span: { start: seg.start, end: seg.start + a.length } });
        break;
      }
      case 'gender': {
        const w = /^[^\p{L}]{0,2}([\p{L}]+)/u.exec(piece);
        const g = w ? genderOf(w[1]) : null;
        if (g && w) consider({ field: 'gender', value: g, confidence: clamp(spanConfidence(ct, seg.start, seg.start + w[0].length)), flags: [], span: { start: seg.start, end: seg.start + w[0].length } });
        break;
      }
      case 'otherDate':
        otherDateRanges.push(seg);
        break;
      default:
        break;
    }
  });

  const have = new Set(Object.keys(labelled) as PatientField[]);
  return [...Object.values(labelled), ...unlabelledCandidates(ct, have, options, otherDateRanges)];
}

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Combine candidates from several passes: per field the highest confidence wins; the same value seen in more than one pass is
 * more trustworthy (+8 each); on a tie a value without flags beats one with flags, then the earlier one wins.
 */
export function mergeCandidates(all: PatientCandidate[]): PatientReading {
  const reading: PatientReading = { patient: {}, confidence: {}, flags: {} };
  for (const f of ['name', 'dob', 'age', 'gender', 'fileNo'] as PatientField[]) {
    const list = all.filter((c) => c.field === f);
    if (!list.length) continue;
    const groups = new Map<string, PatientCandidate[]>();
    for (const c of list) {
      const k = norm(c.value);
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
    let best: { c: PatientCandidate; score: number } | null = null;
    for (const g of groups.values()) {
      const top = g.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      const score = Math.min(100, top.confidence + 8 * (g.length - 1));
      const better = !best || score > best.score || (score === best.score && top.flags.length < best.c.flags.length);
      if (better) best = { c: top, score };
    }
    if (best) {
      reading.patient[f] = best.c.value;
      reading.confidence[f] = clamp(best.score);
      reading.flags[f] = best.c.flags;
    }
  }
  return reading;
}

/** Parse plain text and return the best value per field (no confidences). Kept for callers that only have a string. */
export function parsePatient(t: string, options: ParseOptions = {}): Partial<Pick<Patient, PatientField>> {
  return mergeCandidates(parsePatientCandidates(t, options)).patient;
}

/** All of name, date of birth, age and sex are known with reasonable confidence: no need to look any further. */
export function isCompleteReading(r: PatientReading): boolean {
  return (['name', 'dob', 'age', 'gender'] as PatientField[]).every((f) => r.patient[f] && (r.confidence[f] ?? 0) >= 60);
}

/** A confident name plus at least one of date of birth or age: good enough to stop after the first clear pass. */
export function isGoodEnough(r: PatientReading): boolean {
  const ok = (f: PatientField) => !!r.patient[f] && (r.confidence[f] ?? 0) >= 75;
  return ok('name') && (ok('dob') || ok('age'));
}

export const hasAnything = (r: PatientReading) => Object.keys(r.patient).length > 0;
