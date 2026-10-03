/**
 * Pure parser for the patient header printed on an X-ray (name, date of birth, age, sex, file number).
 * Works on the plain text or on the reader's lines with word confidences, in English and Arabic. No browser APIs.
 *
 * The result is a list of CANDIDATES (value + confidence 0-100 + flags). The scanner collects candidates from several image
 * regions and keeps, per field, the best one ({@link mergeCandidates}); {@link parsePatient} is the one-call convenience.
 */
import type { Patient } from '@/domain/types';
import type { OcrLine } from './ocrSession';

export type PatientField = 'name' | 'age' | 'dob' | 'gender' | 'fileNo';
export type CandidateFlag =
  /** Day and month could be swapped (both 12 or less); the clinic's day-first habit was assumed. */
  | 'ambiguous-date'
  /** The value had no label in front of it (found by its shape only). */
  | 'unlabelled'
  /** The year had two digits; the century was guessed. */
  | 'two-digit-year';

export interface PatientCandidate {
  field: PatientField;
  value: string;
  /** 0-100: the reader's own certainty about those characters, lowered for guesses. */
  confidence: number;
  flags: CandidateFlag[];
}

export interface PatientReading {
  patient: Partial<Pick<Patient, PatientField>>;
  confidence: Partial<Record<PatientField, number>>;
  flags: Partial<Record<PatientField, CandidateFlag[]>>;
}

export interface ParseOptions {
  /** Ambiguous dates (03/04/1990) are read day-first unless this is false. Default true (the clinic's habit). */
  dayFirst?: boolean;
  /** "Today" (tests pin it). */
  now?: Date;
}

/** Confidence given to text that came without any reader confidence (plain strings). */
const NEUTRAL = 80;
const UNLABELLED_CAP = 60;

// ---------------------------------------------------------------------------------------------------------------------
// Text with a confidence per character

interface ConfText {
  text: string;
  conf: number[];
}

const DIRECTION_MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;

/** Same-length cleanup: Arabic/Persian digits to ASCII, odd spaces and direction marks to a plain space. */
function normalizeChars(s: string): string {
  return s
    .replace(DIRECTION_MARKS, ' ')
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\uff1a/g, ':')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\t/g, ' ')
    .replace(/\r/g, '\n');
}

function buildConfText(input: string | OcrLine[]): ConfText {
  if (typeof input === 'string') {
    const text = normalizeChars(input);
    return { text, conf: new Array<number>(text.length).fill(NEUTRAL) };
  }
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

function spanConfidence(ct: ConfText, start: number, end: number): number {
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
// Labels

type LabelField = PatientField | 'otherDate' | 'other';

interface LabelHit {
  field: LabelField;
  start: number;
  end: number;
}

const NB = '(?<![\\p{L}\\p{N}])';
const NA = '(?![\\p{L}\\p{N}])';
const NA_LETTER = '(?![\\p{L}])';

const LABEL_SOURCES: Record<LabelField, { src: string; after?: string }> = {
  name: {
    src:
      "patient['’]?s?\\s*name|pt\\.?\\s*name|pat\\.?\\s*name|full\\s*name|pn|name|اسم\\s*المريض|اسم\\s*الحالة|الاسم|اسم|المريض|patient|pat\\.?|pt",
  },
  fileNo: {
    src:
      'patient\\s*(?:id|no\\.?|number|#)|pat\\.?\\s*id|p\\.?id|chart\\s*(?:no\\.?|number|#|id)?|file\\s*(?:no\\.?|number|#)?|mrn|id\\s*(?:no\\.?|number|#)?|رقم\\s*الملف|رقم\\s*المريض|رقم\\s*الحالة',
    after: NA_LETTER,
  },
  dob: {
    src:
      'date\\s*of\\s*birth|birth\\s*date|birthdate|birth\\s*day|birthday|d\\.?\\s?o\\.?\\s?b\\.?|birth|b\\.?\\s*date|تاريخ\\s*الميلاد|تاريخ\\s*الولادة|الميلاد|الولادة|ميلاد',
  },
  age: { src: 'age|العمر|السن|عمر', after: NA_LETTER },
  gender: { src: 'sex|gender|الجنس|النوع|جنس' },
  otherDate: {
    src:
      '(?:exam(?:ination)?|study|scan|acq(?:uisition)?|exposure|image|taken|captured?|print(?:ed)?|report|acquired)\\s*(?:date|time|on)|date|time|التاريخ|تاريخ|الوقت|وقت',
  },
  other: {
    src:
      'referring|physician|doctor|dr\\.?|operator|clinic|hospital|institution|facility|machine|device|station|الطبيب|الدكتور|دكتور|العيادة|المستشفى|الفني',
  },
};

function findLabels(text: string): LabelHit[] {
  const hits: LabelHit[] = [];
  for (const field of Object.keys(LABEL_SOURCES) as LabelField[]) {
    const { src, after = NA } = LABEL_SOURCES[field];
    const re = new RegExp(`${NB}(?:${src})${after}`, 'giu');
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

const MACHINE_WORDS = new Set(
  (
    'planmeca promax proline prolink proface promax romexis vatech pax green smart reve3d ezdent carestream cs kodak trophy gendex ' +
    'sirona dentsply orthophos galileos schick soredex cranex scanora morita veraview newtom cefla owandy imax i-max ricoh acteon ' +
    'x-mind xmind kavo myray hyperion orthoralix dolphin onyx onyxceph nemo nemoceph ezceph sidexis ' +
    'clinic hospital center centre dental dentistry medical radiology imaging xray x-ray xrays panoramic pano opg ceph cephalometric ' +
    'cbct bitewing periapical lateral left right ap pa kv ma mas sec date time dob age sex gender male female id chart name patient ' +
    'doctor dr mode adult child standard normal size exposure dose program mgy dap cm2 university dentist institute ' +
    'عيادة مستشفى مركز الأسنان الاسنان أسنان اسنان أشعة اشعة مريض المريض الاسم تاريخ ذكر أنثى انثى العمر الجنس دكتور الدكتور الطبيب'
  ).split(/\s+/),
);
const MACHINE_FRAGMENTS = ['planmeca', 'vatech', 'carestream', 'sirona', 'dentsply', 'promax', 'orthophos', 'veraview', 'romexis', 'dolphin', 'عيادة', 'مستشفى'];
const TRAILING_STOP = new Set(['sex', 'gender', 'id', 'dob', 'age', 'male', 'female', 'years', 'yrs', 'year', 'old', 'dr', 'date', 'birth', 'ذكر', 'أنثى', 'انثى', 'العمر']);

const isLatin = (s: string) => /[A-Za-z]/.test(s);

function titleWord(w: string): string {
  if (!isLatin(w)) return w;
  const letters = w.replace(/[^A-Za-z]/g, '');
  const mixed = /[a-z]/.test(letters) && /[A-Z]/.test(letters) && /^[A-Z]/.test(letters);
  if (mixed) return w; // McDonald, DeLuca: already cased by a human
  return w.toLowerCase().replace(/(^|[-'’])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
}

/** Turn the raw run of letters after a name label into a tidy name, or null if it is not a plausible patient name. */
export function cleanName(raw: string): string | null {
  let s = raw.replace(/[|_]+/g, ' ').trim();
  if (!s) return null;
  if (s.includes('^')) {
    // DICOM: Family^Given^Middle^Prefix^Suffix
    const parts = s.split('^').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) s = [parts[1], parts[2] && parts.length <= 3 ? parts[2] : '', parts[0]].filter(Boolean).join(' ');
    else s = parts[0] ?? '';
  } else if ((s.match(/,/g) ?? []).length === 1) {
    const [last, first] = s.split(',').map((p) => p.trim());
    s = last && first && last.split(/\s+/).length <= 3 && first.split(/\s+/).length <= 3 ? `${first} ${last}` : `${last} ${first}`;
  }
  let words = s.replace(/,/g, ' ').split(/\s+/).map((w) => w.replace(/^[.'’-]+|[-'’]+$/g, '')).filter(Boolean);
  // A sex letter or a label word that got glued to the end of the name.
  while (words.length > 1 && TRAILING_STOP.has(words[words.length - 1].toLowerCase())) words.pop();
  if (words.length >= 3 && /^[MFmf]$/.test(words[words.length - 1])) words.pop();
  words = words.filter((w, i) => !(i === 0 && /^(?:mr|mrs|ms|miss|dr|prof|mstr)\.?$/i.test(w) && words.length > 1));
  if (!words.length || words.length > 6) return null;
  const lettersTotal = words.join('').replace(/[^\p{L}]/gu, '').length;
  if (lettersTotal < 3) return null;
  if (words.every((w) => w.replace(/\./g, '').length <= 1)) return null;
  for (const w of words) {
    const lw = w.toLowerCase().replace(/[.]/g, '');
    if (MACHINE_WORDS.has(lw) || MACHINE_FRAGMENTS.some((f) => lw.includes(f))) return null;
  }
  return words.map(titleWord).join(' ');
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

function unlabelledName(ct: ConfText): { value: string; confidence: number } | null {
  // DICOM style Last^First is unmistakable even without a label.
  NAME_DICOM.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NAME_DICOM.exec(ct.text))) {
    const v = cleanName(m[0]);
    if (v) return { value: v, confidence: Math.min(spanConfidence(ct, m.index, m.index + m[0].length), 85) };
  }
  let offset = 0;
  let seen = 0;
  for (const line of ct.text.split('\n')) {
    if (line.trim()) seen++;
    const before = NAME_BEFORE_DATA.exec(line);
    const alone = !before && seen <= 3 ? NAME_ALONE.exec(line) : null;
    const lm = before ?? alone;
    if (lm) {
      const v = cleanName(lm[1]);
      if (v && v.includes(' ')) {
        const s = offset + line.indexOf(lm[1]);
        return { value: v, confidence: Math.min(spanConfidence(ct, s, s + lm[1].length) * 0.7, alone ? 50 : UNLABELLED_CAP) };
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

interface DateHit {
  start: number;
  end: number;
  d: number;
  m: number;
  y: number;
  ambiguous: boolean;
  twoDigitYear: boolean;
  /** The year was written with four digits or as a month name format (safe to use without a label). */
  explicitYear: boolean;
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validYmd = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);

/** Map letters an OCR engine confuses with digits, but only inside things that look like d/m/y dates (same length). */
function fixDigitsInDates(text: string): string {
  return text.replace(/(?<![\p{L}])[0-9OoIl|]{1,4}(?:\s*[-/.]\s*[0-9OoIl|]{1,4}){2}(?![\p{L}\p{N}])/gu, (tok) => {
    if ((tok.match(/\d/g) ?? []).length < 3) return tok;
    return tok.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  });
}

function century(yy: number, now: Date, month: number, day: number): number {
  const y2000 = 2000 + yy;
  const future = y2000 > now.getUTCFullYear() || (y2000 === now.getUTCFullYear() && (month > now.getUTCMonth() + 1 || (month === now.getUTCMonth() + 1 && day > now.getUTCDate())));
  return future ? 1900 + yy : y2000;
}

function findDates(text: string, opts: Required<ParseOptions>): DateHit[] {
  const hits: DateHit[] = [];
  const taken = (s: number, e: number) => hits.some((h) => s < h.end && e > h.start);
  const add = (m: RegExpExecArray, h: Omit<DateHit, 'start' | 'end'>) => {
    const start = m.index;
    const end = m.index + m[0].length;
    if (!taken(start, end)) hits.push({ start, end, ...h });
  };

  // 1990-03-12, 1990/3/12, 1990.03.12
  const iso = /(?<![\d])(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})(?![\d])/g;
  let m: RegExpExecArray | null;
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
      ambiguous = true;
      [d, mo] = opts.dayFirst ? [a, b] : [b, a];
    }
    const y = twoDigitYear ? century(+m[3], opts.now, mo, d) : +m[3];
    if (validYmd(y, mo, d)) add(m, { y, m: mo, d, ambiguous, twoDigitYear, explicitYear: !twoDigitYear });
  }

  // 12 Mar 1990, 12-Mar-90, 12 March 1990, 12 مارس 1990
  const dMonY = /(?<![\d])(\d{1,2})(?:st|nd|rd|th)?[\s\-./,]*([\p{L}]{3,9})\.?[\s\-./,]*(\d{4}|\d{2})(?![\d])/gu;
  while ((m = dMonY.exec(text))) {
    const mo = monthOf(m[2]);
    if (!mo) continue;
    const d = +m[1];
    const two = m[3].length === 2;
    const y = two ? century(+m[3], opts.now, mo, d) : +m[3];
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
  return hits.sort((a, b) => a.start - b.start);
}

const fmtDob = (h: Pick<DateHit, 'd' | 'm' | 'y'>) => `${String(h.d).padStart(2, '0')}-${String(h.m).padStart(2, '0')}-${h.y}`;

function ageInYears(h: DateHit, now: Date): number {
  let a = now.getUTCFullYear() - h.y;
  const md = (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  if (md < h.m * 100 + h.d) a--;
  return a;
}

const plausibleBirth = (h: DateHit, now: Date) => {
  const age = ageInYears(h, now);
  return age >= 0 && age <= 115 && h.y >= 1900;
};

// ---------------------------------------------------------------------------------------------------------------------
// Age, sex, id

const Y_UNIT = '(?:y\\.?\\s?o\\.?|y/o|yrs?\\.?|years?|yr|y|سنة|سنوات|سنه|عام|عاما)';
const M_UNIT = '(?:mos?\\.?|months?|m|شهر|أشهر|اشهر|شهور)';

function formatAge(years: number | null, months: number | null): string {
  return [years !== null ? `${years} Y` : '', months !== null ? `${months} M` : ''].filter(Boolean).join(' ');
}

function parseAgeText(s: string, labelled: boolean): { value: string; length: number } | null {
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

function genderOf(word: string): 'Male' | 'Female' | null {
  const w = word.toLowerCase();
  if (/^(?:f|female|woman|girl|[أاإ]نث[ىي]|امرأة|بنت|انثي)$/u.test(w)) return 'Female';
  if (/^(?:m|male|man|boy|ذكر|رجل|ولد)$/u.test(w)) return 'Male';
  return null;
}

const GENDER_ANY = /(?<![\p{L}\p{N}])(female|male|ذكر|[أاإ]نث[ىي])(?![\p{L}\p{N}])|\(\s*([MF])\s*\)/giu;

const ID_TOKEN = /^[^A-Za-z0-9]{0,2}([A-Za-z0-9][A-Za-z0-9\-_/]{2,23})(?![A-Za-z0-9])/;

function idFromSegment(piece: string): string | null {
  const m = ID_TOKEN.exec(piece);
  if (!m) return null;
  const tok = m[1];
  if (!/\d/.test(tok)) return null;
  if (/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(tok)) return null; // a date
  return tok;
}

// ---------------------------------------------------------------------------------------------------------------------
// Main entry points

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

export function parsePatientCandidates(input: string | OcrLine[], options: ParseOptions = {}): PatientCandidate[] {
  const opts: Required<ParseOptions> = { dayFirst: options.dayFirst ?? true, now: options.now ?? new Date() };
  const ct0 = buildConfText(input);
  const ct: ConfText = { text: fixDigitsInDates(ct0.text), conf: ct0.conf };
  const labels = findLabels(ct.text);
  const dates = findDates(ct.text, opts);

  const labelled: Partial<Record<PatientField, PatientCandidate>> = {};
  const consider = (c: PatientCandidate) => {
    const cur = labelled[c.field];
    if (!cur || c.confidence > cur.confidence) labelled[c.field] = c;
  };
  /** Ranges of text that belong to a label of a field we know, or to an "exam date" style label. */
  const otherDateRanges: Segment[] = [];
  const labelledDateRanges: Segment[] = [];

  labels.forEach((lab, i) => {
    const seg = segmentAfter(ct.text, labels, i);
    if (!seg) return;
    const piece = ct.text.slice(seg.start, seg.end);
    switch (lab.field) {
      case 'name': {
        const n = nameFromSegment(ct, seg);
        if (n) consider({ field: 'name', value: n.value, confidence: clamp(n.confidence), flags: [] });
        break;
      }
      case 'fileNo': {
        const id = idFromSegment(piece);
        if (id) {
          const s = seg.start + piece.indexOf(id);
          consider({ field: 'fileNo', value: id, confidence: clamp(spanConfidence(ct, s, s + id.length)), flags: [] });
        }
        break;
      }
      case 'dob': {
        const h = dates.find((d) => d.start >= seg.start && d.start < seg.end && d.start - seg.start <= 4);
        if (h && plausibleBirth(h, opts.now)) {
          labelledDateRanges.push({ start: h.start, end: h.end });
          const flags: CandidateFlag[] = [];
          let conf = spanConfidence(ct, h.start, h.end);
          if (h.ambiguous) {
            flags.push('ambiguous-date');
            conf *= 0.6;
          }
          if (h.twoDigitYear) {
            flags.push('two-digit-year');
            conf *= 0.85;
          }
          consider({ field: 'dob', value: fmtDob(h), confidence: clamp(conf), flags });
        }
        break;
      }
      case 'age': {
        const a = parseAgeText(piece, true);
        if (a) consider({ field: 'age', value: a.value, confidence: clamp(spanConfidence(ct, seg.start, seg.start + a.length)), flags: [] });
        break;
      }
      case 'gender': {
        const w = /^[^\p{L}]{0,2}([\p{L}]+)/u.exec(piece);
        const g = w ? genderOf(w[1]) : null;
        if (g && w) consider({ field: 'gender', value: g, confidence: clamp(spanConfidence(ct, seg.start, seg.start + w[0].length)), flags: [] });
        break;
      }
      case 'otherDate':
        otherDateRanges.push(seg);
        break;
      default:
        break;
    }
  });

  const out: PatientCandidate[] = Object.values(labelled);

  // --- things found by their shape alone (lower confidence, never override a labelled value) ---
  if (!labelled.name) {
    const n = unlabelledName(ct);
    if (n) out.push({ field: 'name', value: n.value, confidence: clamp(n.confidence), flags: ['unlabelled'] });
  }

  if (!labelled.dob) {
    const inOtherDate = (h: DateHit) => otherDateRanges.some((r) => h.start >= r.start && h.start < r.end && h.start - r.start <= 4);
    const pool = dates.filter((h) => h.explicitYear && !inOtherDate(h) && plausibleBirth(h, opts.now));
    const distinct = new Set(pool.map(fmtDob));
    const oldest = [...pool].sort((a, b) => a.y - b.y || a.m - b.m || a.d - b.d)[0];
    if (oldest) {
      const age = ageInYears(oldest, opts.now);
      if ((distinct.size >= 2 && age >= 3) || age >= 12) {
        const flags: CandidateFlag[] = ['unlabelled'];
        let conf = spanConfidence(ct, oldest.start, oldest.end) * 0.6;
        if (oldest.ambiguous) {
          flags.push('ambiguous-date');
          conf *= 0.8;
        }
        out.push({ field: 'dob', value: fmtDob(oldest), confidence: clamp(Math.min(conf, UNLABELLED_CAP)), flags });
      }
    }
  }

  if (!labelled.age) {
    const re = new RegExp(`(?<![\\d.\\p{L}])(\\d{1,3})\\s*${Y_UNIT}(?![\\p{L}])`, 'giu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(ct.text))) {
      const a = parseAgeText(ct.text.slice(m.index), false);
      if (a && a.value.includes('Y')) {
        out.push({ field: 'age', value: a.value, confidence: clamp(Math.min(spanConfidence(ct, m.index, m.index + a.length) * 0.7, 65)), flags: ['unlabelled'] });
        break;
      }
    }
  }

  if (!labelled.gender) {
    GENDER_ANY.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = GENDER_ANY.exec(ct.text))) {
      const g = genderOf(m[1] ?? m[2]);
      if (g) {
        out.push({ field: 'gender', value: g, confidence: clamp(Math.min(spanConfidence(ct, m.index, m.index + m[0].length) * 0.8, 70)), flags: ['unlabelled'] });
        break;
      }
    }
  }
  return out;
}

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Combine candidates from several passes: per field the highest confidence wins; the same value seen in more than one pass is
 * more trustworthy (+8 each); on a tie a value without flags beats one with flags, then the earlier one wins.
 */
export function mergeCandidates(all: PatientCandidate[]): PatientReading {
  const reading: PatientReading = { patient: {}, confidence: {}, flags: {} };
  const fields: PatientField[] = ['name', 'dob', 'age', 'gender', 'fileNo'];
  for (const f of fields) {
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
      const better =
        !best || score > best.score || (score === best.score && top.flags.length < best.c.flags.length);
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
