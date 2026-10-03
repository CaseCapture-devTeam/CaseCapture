/**
 * Pure parser for the printed values of a cephalometric tracing / analysis report (Dolphin, OnyxCeph, Romexis, Vatech EzCeph,
 * Carestream, NemoCeph style). It receives the text the on-device reader found and returns the 13 measurements the Cephalometric
 * widget stores: the 13 it always had (sna, snb, anb, wits, fma, snmp, lafh, u1sn, impa, interincisal, nla, eUpper, eLower) and the
 * measurements of the Steiner, Tweed, McNamara, Ricketts, Downs and Jarabak analyses (see CEPH_KEYS).
 *
 * Reports print a table row such as "SNA  82.0 °  84.5  +2.5" (norm, measured value, difference) in a layout that differs per
 * program, so the parser:
 *  - finds each measurement by its many names ("SN-MP", "SN/GoGn", "MP-SN" ...), several per line allowed;
 *  - works out which number is the MEASURED value: from the table header words when there are any, from explicit cues
 *    ("Norm 82", "± 2", "+2.5"), from arithmetic (value - norm = difference), by dropping numbers equal to the standard norm,
 *    and by rejecting numbers outside a sane range for that measurement;
 *  - reads decimal commas, unicode minus signs, Arabic-Indic digits and tolerates letters mistaken for digits;
 *  - gives every value a confidence and flags; when it is unsure it says so instead of guessing silently.
 */
import type { Norm } from '@/features/specialties/widgets/schema';
import { CEPH_SECTIONS } from '@/features/specialties/widgets/tools/ceph.tool';
import type { OcrLine } from './ocrSession';

export type CephKey =
  // the first 13 (unchanged)
  | 'sna' | 'snb' | 'anb' | 'wits' | 'fma' | 'snmp' | 'lafh' | 'u1sn' | 'impa' | 'interincisal' | 'nla' | 'eUpper' | 'eLower'
  // Steiner and Tweed
  | 'snd' | 'u1na' | 'u1naMm' | 'l1nb' | 'l1nbMm' | 'occSn' | 'fmia'
  // McNamara
  | 'aNperp' | 'pogNperp' | 'coA' | 'coGn' | 'mmDiff' | 'lafhMm'
  // Ricketts and Downs
  | 'facialAxis' | 'facialDepth' | 'lfhAngle' | 'convexityMm' | 'l1apog' | 'convexityAngle' | 'abPlane' | 'yAxis' | 'occPlaneFh' | 'l1Occ' | 'u1apog'
  // Jarabak
  | 'saddle' | 'articular' | 'gonial' | 'jarabakSum' | 'sGo' | 'nMe' | 'jarabakRatio';
export const CEPH_KEYS: readonly CephKey[] = [
  'sna', 'snb', 'anb', 'wits', 'fma', 'snmp', 'lafh', 'u1sn', 'impa', 'interincisal', 'nla', 'eUpper', 'eLower',
  'snd', 'u1na', 'u1naMm', 'l1nb', 'l1nbMm', 'occSn', 'fmia',
  'aNperp', 'pogNperp', 'coA', 'coGn', 'mmDiff', 'lafhMm',
  'facialAxis', 'facialDepth', 'lfhAngle', 'convexityMm', 'l1apog', 'convexityAngle', 'abPlane', 'yAxis', 'occPlaneFh', 'l1Occ', 'u1apog',
  'saddle', 'articular', 'gonial', 'jarabakSum', 'sGo', 'nMe', 'jarabakRatio',
];

export type CephFlag =
  /** Several numbers on the row; the measured value was chosen by elimination. */
  | 'column-guess'
  /** The number equals the standard norm exactly: it may be the norm column, not the patient. */
  | 'equals-norm'
  /** Could be more than one of the numbers on the row. */
  | 'ambiguous'
  /** ANB does not equal SNA - SNB. */
  | 'inconsistent-anb'
  /** The second reading of the value cell disagrees with the first (both are kept as alternatives). */
  | 'reread-mismatch'
  /** The measurement name was recognised by close resemblance, not exactly. */
  | 'fuzzy-label'
  /** Several units are possible for this number and the report prints none. */
  | 'unit-unsure';

/** How a value was double-checked: a real PDF text layer, two independent readings that agree, or arithmetic on the row. */
export type CephVerified = 'exact-text' | 'two-reads' | 'arith' | 'none';

export type CephLevel = 'high' | 'medium' | 'low';

export interface CephReading {
  key: CephKey;
  value: number;
  unit: '°' | 'mm' | '%';
  /** 0-100 */
  confidence: number;
  level: CephLevel;
  flags: CephFlag[];
  /** The text row it came from (for the dentist to compare with the report). */
  source: string;
  /** How the value was double-checked. Plain text and single reads are 'none'. */
  verified: CephVerified;
  /** Whether the measurement NAME was matched exactly or by close resemblance (fuzzy: never pre-ticked). */
  labelMatch: 'exact' | 'fuzzy';
  /** Other values the cell may hold (the second reading, a repaired degree sign ...), best first. */
  alternatives?: number[];
  /** The row (label to last cell) in the pixels of the source picture / PDF page: for the "what was read" strip. */
  box?: CephBox;
  /** The value cell itself, same pixel space. */
  cell?: CephBox;
  /** Page of the document (0-based). */
  page?: number;
  /** With flag 'unit-unsure': the other measurement this number may belong to (same name, other unit: LAFH % / mm, U1-NA ° / mm). */
  altKey?: CephKey;
  /** Which opened document it came from; set by the review dialog when it reads several inputs. */
  docId?: number;
}

export interface CephBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CephParse {
  readings: CephReading[];
  /** SNA - SNB when ANB itself was not printed: shown for information, never stored (the widget calculates it). */
  derivedAnb?: number;
  /** How many measurements were found (a derived ANB counts). */
  found: number;
  total: number;
  /** Diagnostics of a document read (absent for plain text). */
  stats?: CephReadStats;
}

export interface CephReadStats {
  /** Engine passes made and engine time (ms). */
  passes: number;
  ms: number;
  /** The table as the survey found it (page pixels), when it was found. */
  tableBox?: CephBox | null;
  /** Tilt that was corrected, degrees. */
  skew?: number;
  /** True when the words came from a PDF text layer (no engine at all). */
  textLayer?: boolean;
}

const UNITS: Record<CephKey, CephReading['unit']> = {
  sna: '°', snb: '°', anb: '°', wits: 'mm', fma: '°', snmp: '°', lafh: '%', u1sn: '°', impa: '°', interincisal: '°', nla: '°', eUpper: 'mm', eLower: 'mm',
  snd: '°', u1na: '°', u1naMm: 'mm', l1nb: '°', l1nbMm: 'mm', occSn: '°', fmia: '°',
  aNperp: 'mm', pogNperp: 'mm', coA: 'mm', coGn: 'mm', mmDiff: 'mm', lafhMm: 'mm',
  facialAxis: '°', facialDepth: '°', lfhAngle: '°', convexityMm: 'mm', l1apog: 'mm', convexityAngle: '°', abPlane: '°', yAxis: '°', occPlaneFh: '°', l1Occ: '°', u1apog: 'mm',
  saddle: '°', articular: '°', gonial: '°', jarabakSum: '°', sGo: 'mm', nMe: 'mm', jarabakRatio: '%',
};

/** Believable values for a patient (tighter than what the form accepts); a number outside is a misread or another column. */
const SANE: Record<CephKey, [number, number]> = {
  sna: [65, 100], snb: [60, 100], anb: [-12, 18], wits: [-16, 16], fma: [8, 55], snmp: [15, 60], lafh: [40, 70],
  u1sn: [70, 140], impa: [65, 125], interincisal: [90, 180], nla: [60, 140], eUpper: [-15, 15], eLower: [-15, 15],
  snd: [60, 95], u1na: [-5, 50], u1naMm: [-8, 16], l1nb: [0, 60], l1nbMm: [-6, 16], occSn: [0, 35], fmia: [40, 100],
  aNperp: [-12, 15], pogNperp: [-25, 15], coA: [70, 115], coGn: [95, 150], mmDiff: [10, 50], lafhMm: [50, 95],
  facialAxis: [75, 105], facialDepth: [75, 100], lfhAngle: [35, 60], convexityMm: [-8, 12], l1apog: [-8, 12], convexityAngle: [-25, 25], abPlane: [-15, 5], yAxis: [50, 75], occPlaneFh: [-5, 25], l1Occ: [-5, 45], u1apog: [-6, 12],
  saddle: [105, 145], articular: [125, 165], gonial: [105, 145], jarabakSum: [360, 430], sGo: [45, 100], nMe: [80, 150], jarabakRatio: [45, 85],
};

/**
 * The widget's own norm (middle of the normal band; the general norm when it depends on sex or age), used to spot the "norm" column.
 * A measurement without a norm is simply left out, so it is never mistaken for a printed norm.
 */
export const STANDARD_NORM: Partial<Record<CephKey, number>> = (() => {
  const out: Partial<Record<CephKey, number>> = {};
  for (const sec of CEPH_SECTIONS) {
    for (const f of sec.fields) {
      const raw = (f as { norm?: Norm }).norm;
      if (!raw) continue;
      const n = 'general' in raw ? raw.general : raw;
      out[f.key as CephKey] = 'mean' in n ? n.mean : (n.low + n.high) / 2;
    }
  }
  return out;
})();

// ---------------------------------------------------------------------------------------------------------------------
// Names of each measurement

const SEP = '\\s*[-/.]?\\s*';

// A tooth-to-line measurement is printed twice by most programs, once as an angle and once as a distance: the hint after the name says which.
const MM_HINT = '[\\s(]*(?:mm|dist(?:ance)?|lin(?:ear)?)';
const toLine = (tooth: string, line: string) => `(?:${tooth})\\s*(?:to|[-/])\\s*${line}`;
const U1 = 'u\\s*1|ui|(?:upper|max(?:illary)?\\.?)\\s*incisor';
const L1 = 'l\\s*1|li|md\\s*1|(?:lower|mand(?:ibular)?\\.?)\\s*incisor';
const U1_NA = toLine(U1, 'na');
const L1_NB = toLine(L1, 'nb');
const NOT_ANGLE = '(?!\\s*(?:angle|\\(\\s*(?:deg|°)))';

const LABELS: Record<CephKey, string[]> = {
  sna: [`s${SEP}n${SEP}a`, 'sella[-\\s]*nasion[-\\s]*a'],
  snb: [`s${SEP}n${SEP}b`, 'sella[-\\s]*nasion[-\\s]*b'],
  anb: [`a${SEP}n${SEP}b`],
  wits: ['wits(?:\\s*appraisal)?', 'ao\\s*[-/]\\s*bo'],
  fma: ['fma', 'fmpa', 'fh\\s*[-/]\\s*mp', 'fh\\s*[-/]\\s*mandibular(?:\\s*plane)?', 'fh\\s*to\\s*mp', 'frankfort[-\\s]*mandibular(?:\\s*plane)?(?:\\s*angle)?', 'fh\\s*[-/]\\s*go\\s*-?\\s*gn'],
  snmp: [
    'sn\\s*[-/]\\s*mp', 'mp\\s*[-/]\\s*sn', 'sn\\s*[-/]\\s*go\\s*-?\\s*gn', 'gogn\\s*[-/]\\s*sn', 'sn\\s*[-/]\\s*go\\s*-?\\s*me', 'sn\\s*[-/]\\s*ml', 'sn\\s*[-/]\\s*mand(?:ibular)?(?:\\s*plane)?',
    'sn\\s*to\\s*(?:mp|go\\s*-?\\s*gn|mandibular\\s*plane)', 'sn\\s*[-/]\\s*gn\\s*-?\\s*go',
  ],
  lafh: ['lafh', 'ans\\s*-?\\s*me(?:\\s*[/]\\s*n\\s*-?\\s*me)?', 'lower\\s*(?:anterior\\s*)?face\\s*height', 'lfh(?:\\s*[/]\\s*tfh)?', 'lafh\\s*[/]\\s*tafh'],
  u1sn: ['u\\s*1\\s*[-/]\\s*sn', 'ui\\s*[-/]\\s*sn', 'u\\s*1\\s*to\\s*sn', 'sn\\s*[-/]\\s*u\\s*1', '(?:upper|max(?:illary)?\\.?)\\s*(?:incisor|1)\\s*(?:to|[-/])\\s*sn', 'u1\\s*[-/]\\s*sella'],
  impa: ['impa', 'l\\s*1\\s*[-/]\\s*mp', 'li\\s*[-/]\\s*mp', 'l\\s*1\\s*to\\s*mp', 'l\\s*1\\s*[-/]\\s*go\\s*-?\\s*(?:me|gn)', 'md\\s*1\\s*[-/]\\s*mp', 'mp\\s*[-/]\\s*l\\s*1', '(?:lower|mand(?:ibular)?\\.?)\\s*(?:incisor|1)\\s*(?:to|[-/])\\s*mp'],
  interincisal: ['inter\\s*-?\\s*incisal(?:\\s*angle)?', 'u\\s*1\\s*[-/]\\s*l\\s*1', 'ui\\s*[-/]\\s*li', 'u\\s*1\\s*to\\s*l\\s*1', 'l\\s*1\\s*[-/]\\s*u\\s*1', 'upper\\s*1\\s*to\\s*lower\\s*1'],
  nla: ['nasolabial(?:\\s*angle)?', 'nla', '(?:cm|col(?:umella)?)\\s*[-/]\\s*sn\\s*[-/]\\s*ls'],
  eUpper: [
    '(?:upper\\s*lip|ls|ul)\\s*(?:to|[-/])\\s*(?:\\(?ricketts\\)?\\s*)?(?:e[-\\s]*(?:line|plane)|esthetic\\s*plane)', 'upper\\s*lip\\s*\\(?ls\\)?\\s*(?:to|[-/])\\s*e[-\\s]*(?:line|plane)',
    'e[-\\s]*(?:line|plane)\\s*[-:/(]*\\s*(?:upper\\s*lip|ls)', 'ls\\s*[-/]\\s*e(?![a-z])', 'ricketts[^0-9\\n]{0,14}upper\\s*lip',
  ],
  eLower: [
    '(?:lower\\s*lip|li|ll)\\s*(?:to|[-/])\\s*(?:\\(?ricketts\\)?\\s*)?(?:e[-\\s]*(?:line|plane)|esthetic\\s*plane)', 'lower\\s*lip\\s*\\(?li\\)?\\s*(?:to|[-/])\\s*e[-\\s]*(?:line|plane)',
    'e[-\\s]*(?:line|plane)\\s*[-:/(]*\\s*(?:lower\\s*lip|li)', 'li\\s*[-/]\\s*e(?![a-z])', 'ricketts[^0-9\\n]{0,14}lower\\s*lip',
  ],
  snd: [`s${SEP}n${SEP}d`, 'sella[-\\s]*nasion[-\\s]*d'],
  u1na: [`${U1_NA}(?!${MM_HINT})`],
  u1naMm: [`${U1_NA}${MM_HINT}\\)?`],
  l1nb: [`${L1_NB}(?!${MM_HINT})`],
  l1nbMm: [`${L1_NB}${MM_HINT}\\)?`],
  occSn: ['occ(?:lusal)?\\s*(?:plane)?\\s*(?:to|[-/])\\s*sn', 'sn\\s*(?:to|[-/])\\s*occ(?:lusal)?(?:\\s*plane)?', 'sn\\s*[-/]\\s*op', 'op\\s*[-/]\\s*sn'],
  fmia: ['fmia', 'fh\\s*[-/]\\s*l\\s*1', 'l\\s*1\\s*[-/]\\s*fh', 'fh\\s*[-/]\\s*li', 'lower\\s*incisor\\s*(?:to|[-/])\\s*(?:fh|frankfort)'],
  aNperp: ['a(?:\\s*point)?\\s*(?:to|[-/])\\s*n[-\\s]*perp(?:endicular)?', 'n[-\\s]*perp(?:endicular)?\\s*(?:to|[-/])\\s*a(?:\\s*point)?'],
  pogNperp: ['(?:pog(?:onion)?|pg)\\s*(?:to|[-/])\\s*n[-\\s]*perp(?:endicular)?', 'n[-\\s]*perp(?:endicular)?\\s*(?:to|[-/])\\s*(?:pog(?:onion)?|pg)'],
  coA: ['co\\s*[-/]\\s*a', '(?:effective\\s*)?(?:midfacial|maxillary)\\s*length'],
  coGn: ['co\\s*[-/]\\s*gn', '(?:effective\\s*)?mandibular\\s*length'],
  mmDiff: ['maxillo\\s*-?\\s*mandibular\\s*(?:differential|difference)', 'max(?:illary)?\\s*[-/]\\s*mand(?:ibular)?\\s*diff(?:erence|erential)?', 'mx\\s*[-/]\\s*md\\s*diff(?:erence|erential)?'],
  lafhMm: ['ans\\s*-?\\s*me\\s*\\(\\s*mm\\s*\\)', 'lafh\\s*\\(\\s*mm\\s*\\)', 'lower\\s*(?:anterior\\s*)?face\\s*height\\s*\\(\\s*mm\\s*\\)'],
  facialAxis: ['facial\\s*axis', 'ba\\s*-?\\s*n\\s*(?:to|[-/^])\\s*pt\\s*-?\\s*gn'],
  facialDepth: ['facial\\s*depth', 'facial\\s*angle', 'fh\\s*(?:to|[-/])\\s*n\\s*-?\\s*pog'],
  lfhAngle: ['lower\\s*face\\s*height\\s*\\(\\s*(?:ans\\s*-?\\s*xi\\s*-?\\s*pm|angle)\\s*\\)', 'ans\\s*-?\\s*xi\\s*-?\\s*pm', 'lfh\\s*angle'],
  convexityMm: [`convexity${NOT_ANGLE}(?:\\s*of\\s*(?:point\\s*)?a)?`, 'a\\s*(?:to|[-/])\\s*n\\s*-?\\s*pog'],
  l1apog: [toLine(L1, 'a\\s*-?\\s*pog(?:onion)?')],
  convexityAngle: ['angle\\s*of\\s*convexity', 'convexity\\s*(?:angle|\\(\\s*(?:deg|°)[^)]*\\))', 'n\\s*-?\\s*a\\s*-?\\s*pog'],
  abPlane: ['a\\s*-?\\s*b\\s*plane(?:\\s*angle)?', 'ab\\s*plane', 'a\\s*-?\\s*b\\s*to\\s*n\\s*-?\\s*pog'],
  yAxis: ['y\\s*-?\\s*axis', 'growth\\s*axis', 's\\s*-?\\s*gn\\s*[-/]\\s*fh'],
  occPlaneFh: ['occ(?:lusal)?\\s*(?:plane)?\\s*(?:to|[-/])\\s*(?:fh|frankfort)', '(?:fh|frankfort)\\s*[-/]\\s*occ(?:lusal)?(?:\\s*plane)?', 'cant\\s*of\\s*(?:the\\s*)?occlusal\\s*plane'],
  l1Occ: [toLine(L1, 'occ(?:lusal)?(?:\\s*plane)?'), 'occ(?:lusal)?\\s*plane\\s*(?:to|[-/])\\s*l\\s*1'],
  u1apog: [toLine(U1, 'a\\s*-?\\s*pog(?:onion)?')],
  saddle: ['saddle(?:\\s*angle)?', 'n\\s*-?\\s*s\\s*-?\\s*ar'],
  articular: ['articular(?:\\s*angle)?', 's\\s*-?\\s*ar\\s*-?\\s*go'],
  gonial: ['(?<!(?:upper|lower)\\s*)gonial(?:\\s*angle)?', 'ar\\s*-?\\s*go\\s*-?\\s*(?:me|gn)'],
  jarabakSum: ['sum\\s*of\\s*(?:the\\s*)?(?:posterior\\s*|three\\s*)?angles?', 'total\\s*of\\s*(?:the\\s*)?angles', 'bj[oö]rk\\s*sum', 'jarabak\\s*sum'],
  sGo: ['posterior\\s*(?:face|facial)\\s*height', 'pfh(?!\\s*/)', 's\\s*-?\\s*go(?!\\s*/)'],
  nMe: ['anterior\\s*(?:face|facial)\\s*height', 'afh', 'total\\s*(?:anterior\\s*)?face\\s*height', 'tafh', 'n\\s*-?\\s*me'],
  jarabakRatio: ['s\\s*-?\\s*go\\s*/\\s*n\\s*-?\\s*me', 'pfh\\s*/\\s*afh', 'posterior\\s*/\\s*anterior(?:\\s*(?:face|facial))?(?:\\s*height)?(?:\\s*ratio)?', 'jarabak\\s*ratio', '(?:face|facial)\\s*height\\s*ratio'],
};
/** Measurements printed as an angle and a distance under one name. */
const DISTANCE_MATE: Partial<Record<CephKey, CephKey>> = { u1na: 'u1naMm', l1nb: 'l1nbMm' };
const LABEL_RES = Object.fromEntries(CEPH_KEYS.map((k) => [k, new RegExp(`(?<![a-z0-9])(?:${LABELS[k].join('|')})(?![a-z])`, 'gi')])) as Record<CephKey, RegExp>;

/** "E-line" on a line of its own opens a block whose rows are just "Upper lip" / "Lower lip". */
const E_CONTEXT = /e[-\s]*(?:line|plane)|esthetic\s*plane|ricketts/i;
const E_ROW_UPPER = /^\W*(?:upper\s*lip|ls|ul)(?![a-z])/i;
const E_ROW_LOWER = /^\W*(?:lower\s*lip|li|ll)(?![a-z])/i;

// ---------------------------------------------------------------------------------------------------------------------
// Text preparation (same-length cleanups so reader confidences still line up)

interface Row {
  text: string;
  conf: number[];
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function cleanChars(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[\u2212\u2013\u2014\u2012\u2010\u2011]/g, '-')
    .replace(/[º˚]/g, '°')
    .replace(/\u00b1|\+\/-/g, '±')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    // 82,5 -> 82.5 (decimal comma): same length
    .replace(/(\d),(?=\d)/g, '$1.')
    // letters read instead of digits, only touching digits: 8O.5, 82.O, l5
    .replace(/(?<=\d)[Oo](?=[\d.]|(?![A-Za-z]))/g, '0')
    .replace(/(?<=[.,])[Oo](?![A-Za-z])/g, '0')
    .replace(/(?<=\d)[lI](?=[\d.])/g, '1');
}

function toRows(input: string | OcrLine[]): Row[] {
  if (typeof input === 'string') {
    return input
      .split(/\r?\n/)
      .map(cleanChars)
      .filter((t) => t.trim())
      .map((text) => ({ text, conf: new Array<number>(text.length).fill(90) }));
  }
  return input
    .map((l): Row => {
      if (l.words?.length) {
        let text = '';
        const conf: number[] = [];
        l.words.forEach((w, i) => {
          const t = cleanChars(w.text);
          if (i) {
            text += ' ';
            conf.push(l.confidence);
          }
          text += t;
          for (let k = 0; k < t.length; k++) conf.push(w.confidence);
        });
        return { text, conf };
      }
      const text = cleanChars(l.text.replace(/\n/g, ' '));
      return { text, conf: new Array<number>(text.length).fill(l.confidence) };
    })
    .filter((r) => r.text.trim());
}

const avgConf = (row: Row, s: number, e: number): number => {
  let sum = 0;
  let n = 0;
  for (let i = s; i < e && i < row.text.length; i++) {
    if (row.text[i] === ' ') continue;
    sum += row.conf[i];
    n++;
  }
  return n ? sum / n : 70;
};

// ---------------------------------------------------------------------------------------------------------------------
// Table header: which role does each numeric column have?

type Role = 'value' | 'norm' | 'sd' | 'dev' | 'range';
const ROLE_WORDS: [Role, RegExp][] = [
  ['sd', /std\.?\s*dev\.?|standard\s*deviation|(?<![a-z])s\.?d\.?(?![a-z])|الانحراف/gi],
  ['dev', /(?<![a-z])dev(?:iation)?(?![a-z])|(?<![a-z])diff(?:erence)?(?![a-z])|delta|Δ|z[-\s]?score|الفرق/gi],
  ['norm', /(?<![a-z])(?:norm|normal|mean|standard|std|reference|ref|average|avg|population)(?![a-z])|الطبيعي|المعدل|المعياري/gi],
  ['value', /(?<![a-z])(?:value|measured|patient|pt|actual|result|current|reading|case)(?![a-z])|القيمة|المريض|المقاس/gi],
  ['range', /(?<![a-z])(?:min|max|range)(?![a-z])/gi],
];

/** Ordered numeric-column roles of a header row, or null when the row is not a header. */
function headerRoles(text: string): Role[] | null {
  if ((text.match(/\d/g) ?? []).length > 2) return null;
  const hits: { role: Role; at: number; end: number }[] = [];
  for (const [role, re] of ROLE_WORDS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) hits.push({ role, at: m.index, end: m.index + m[0].length });
  }
  hits.sort((a, b) => a.at - b.at || b.end - a.end);
  const kept: typeof hits = [];
  let last = -1;
  for (const h of hits) {
    if (h.at < last) continue;
    kept.push(h);
    last = h.end;
  }
  const roles = kept.map((h) => h.role);
  return new Set(roles).size >= 2 || (roles.length >= 2 && roles.includes('value')) ? roles : null;
}

/** Roles whose column may be missing from a row (no SD printed, no difference...). */
const DROPPABLE: Role[] = ['sd', 'dev', 'range', 'norm'];

function roleVariants(roles: Role[], n: number): Role[][] {
  const idx = roles.map((r, i) => (DROPPABLE.includes(r) ? i : -1)).filter((i) => i >= 0);
  const out: { v: Role[]; dropped: number; sdFirst: number }[] = [];
  for (let mask = 0; mask < 1 << idx.length; mask++) {
    const drop = new Set(idx.filter((_, b) => mask & (1 << b)));
    const v = roles.filter((_, i) => !drop.has(i));
    if (v.length === n && v.includes('value')) out.push({ v, dropped: drop.size, sdFirst: [...drop].filter((i) => roles[i] === 'sd').length });
  }
  out.sort((a, b) => a.dropped - b.dropped || b.sdFirst - a.sdFirst);
  return out.map((o) => o.v);
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers in a segment

interface Num {
  value: number;
  start: number;
  end: number;
  unit?: CephReading['unit'];
  plus: boolean;
  cue?: Role;
}

const CUE_WORDS: [Role, RegExp][] = [
  ['norm', /(?:norm|normal|mean|std|standard|ref|reference|avg|average)[\s:=(]*$/i],
  ['dev', /(?:dev|deviation|diff|difference|delta|Δ|sd)[\s:=(]*$/i],
  ['value', /(?:value|measured|patient|actual|pt|result)[\s:=(]*$/i],
];

/** Numbers of a text span, leaving out "± sd" and "a - b" ranges (those belong to the norm). */
function numbersIn(row: Row, from: number, to: number): Num[] {
  let seg = row.text.slice(from, to);
  const mask = (re: RegExp) => {
    seg = seg.replace(re, (m) => ' '.repeat(m.length));
  };
  mask(/±\s*\d+(?:\.\d+)?/g);
  seg = seg.replace(/(?<![\d.])(\d+(?:\.\d+)?)(\s+-\s+|-)(\d+(?:\.\d+)?)(?![\d])/g, (m, a: string, _sep: string, b: string) => (+b > +a ? ' '.repeat(m.length) : m));
  const out: Num[] = [];
  const re = /(?<![A-Za-z\d.])([-+]?)(\d+(?:\.\d+)?)(?![\d])(?:\s*(°|deg(?:rees?)?|mm|%))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(seg))) {
    const value = (m[1] === '-' ? -1 : 1) * Number(m[2]);
    if (!Number.isFinite(value)) continue;
    const u = m[3]?.toLowerCase();
    const unit = u === 'mm' ? 'mm' : u === '%' ? '%' : u ? '°' : undefined;
    const before = seg.slice(Math.max(0, m.index - 16), m.index);
    const lastNumber = before.search(/\d(?!.*\d)/);
    const ctx = lastNumber >= 0 ? before.slice(lastNumber + 1) : before;
    const cue = CUE_WORDS.find(([, c]) => c.test(ctx))?.[0];
    out.push({ value, start: from + m.index, end: from + m.index + m[0].length, unit, plus: m[1] === '+', cue });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Picking the measured value of one row

interface Choice {
  value: number;
  base: number;
  flags: CephFlag[];
  start: number;
  end: number;
}

const near = (a: number, b: number, tol = 0.11) => Math.abs(a - b) <= tol;

function pickValue(key: CephKey, nums: Num[], roles: Role[] | null): Choice | null {
  const [lo, hi] = SANE[key];
  const unit = UNITS[key];
  const std = STANDARD_NORM[key] ?? Number.NaN;
  const okNum = (n: Num) => n.value >= lo && n.value <= hi && (!n.unit || n.unit === unit);
  const done = (n: Num, base: number, flags: CephFlag[] = []): Choice => ({ value: n.value, base, flags, start: n.start, end: n.end });

  // 1. Table header: the column whose heading says "value / measured / patient".
  if (roles) {
    for (const variant of roleVariants(roles, nums.length)) {
      const n = nums[variant.indexOf('value')];
      if (n && okNum(n)) return done(n, 88);
    }
  }

  // 2. Words in the row itself ("Norm 82", "Value: 84.5").
  const cuedValue = nums.filter((n) => n.cue === 'value' && okNum(n));
  if (cuedValue.length === 1) return done(cuedValue[0], 86);

  // 3. Numbers that are plausible for this measurement at all, without the ones named norm or difference.
  const named = nums.filter((n) => n.cue !== 'norm' && n.cue !== 'dev');
  let cands = named.filter(okNum);
  if (!cands.length) return null;
  if (cands.length === 1) {
    const n = cands[0];
    const equalsNorm = near(n.value, std, 0.05);
    return done(n, equalsNorm && nums.length > 1 ? 66 : 84, equalsNorm ? ['equals-norm'] : []);
  }

  // 4. "+2.5" is a difference column; drop signed-plus numbers when others remain.
  const unsigned = cands.filter((n) => !n.plus);
  if (unsigned.length && unsigned.length < cands.length) cands = unsigned;
  if (cands.length === 1) return done(cands[0], 76);

  // 5. value - norm = difference: a triple that adds up tells which is which.
  for (const v of cands) {
    for (const nm of nums) {
      if (nm === v) continue;
      for (const d of nums) {
        if (d === v || d === nm) continue;
        if (near(v.value - nm.value, d.value) && Math.abs(d.value) <= Math.abs(v.value) && (near(nm.value, std, 0.6) || !okNum(d))) return done(v, 80);
      }
    }
  }

  // 6. Drop numbers equal to the standard norm (the norm column), keep the rest.
  const notNorm = cands.filter((n) => !near(n.value, std, 0.05));
  if (notNorm.length > 1 && notNorm.every((n) => n.value === notNorm[0].value)) return done(notNorm[0], 66, ['column-guess']);
  if (notNorm.length === 1) return done(notNorm[0], 62, ['column-guess']);
  if (notNorm.length === 0) return done(cands[0], 55, ['equals-norm', 'column-guess']);
  return done(notNorm[0], 40, ['column-guess', 'ambiguous']);
}

// ---------------------------------------------------------------------------------------------------------------------
// Whole text

interface Hit {
  key: CephKey;
  start: number;
  end: number;
}

function labelHits(text: string, eBlock: boolean): Hit[] {
  const hits: Hit[] = [];
  for (const key of CEPH_KEYS) {
    const re = LABEL_RES[key];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key, start: m.index, end: m.index + m[0].length });
    }
  }
  if (eBlock && !hits.length) {
    const u = E_ROW_UPPER.exec(text);
    const l = E_ROW_LOWER.exec(text);
    if (u) hits.push({ key: 'eUpper', start: 0, end: u[0].length });
    else if (l) hits.push({ key: 'eLower', start: 0, end: l[0].length });
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Hit[] = [];
  let last = -1;
  for (const h of hits) {
    if (h.start < last) continue;
    kept.push(h);
    last = h.end;
  }
  return kept;
}

const levelOf = (c: number): CephLevel => (c >= 70 ? 'high' : c >= 50 ? 'medium' : 'low');

/** The readings of one reader pass, before the cross-checks of {@link finish} (collect several passes, then finish once). */
export function parseCephRaw(input: string | OcrLine[]): CephReading[] {
  const rows = toRows(input);
  const found: CephReading[] = [];
  let header: { roles: Role[]; at: number } | null = null;
  let eBlockUntil = -1;

  rows.forEach((row, i) => {
    const hr = headerRoles(row.text);
    if (hr) header = { roles: hr, at: i };
    if (E_CONTEXT.test(row.text) && !(row.text.match(/\d/g) ?? []).length) eBlockUntil = i + 4;
    const hits = labelHits(row.text, i <= eBlockUntil);
    if (!hits.length) return;
    const roles = header && i - header.at <= 30 ? header.roles : null;

    const emit = (key: CephKey, pick: Choice | null) => {
      if (!pick) return;
      const ocr = avgConf(row, pick.start, pick.end);
      let confidence = pick.base * (0.6 + 0.4 * (ocr / 100));
      if (pick.flags.includes('equals-norm')) confidence -= 6;
      confidence = Math.max(1, Math.min(100, Math.round(confidence)));
      found.push({ key, value: Math.round(pick.value * 100) / 100, unit: UNITS[key], confidence, level: levelOf(confidence), flags: pick.flags, source: row.text.trim(), verified: 'none', labelMatch: 'exact' });
    };

    // "SNA / SNB / ANB   82 / 79 / 3": several names, then as many numbers in the same order.
    const segEnd = (k: number) => (k + 1 < hits.length ? hits[k + 1].start : row.text.length);
    const bare = hits.length > 1 && hits.slice(0, -1).every((h, k) => !/\d/.test(row.text.slice(h.end, segEnd(k))) && /^[\s/,|;:()°%mm.-]*$/i.test(row.text.slice(h.end, segEnd(k))));
    if (bare) {
      const nums = numbersIn(row, hits[hits.length - 1].end, row.text.length);
      if (nums.length === hits.length) {
        hits.forEach((h, k) => emit(h.key, okAlone(h.key, nums[k]) ? { value: nums[k].value, base: 82, flags: [], start: nums[k].start, end: nums[k].end } : null));
        return;
      }
    }

    hits.forEach((h, k) => {
      // A name repeated for the same measurement ("IMPA (L1-GoMe)") shares the numbers after the last of them.
      if (k + 1 < hits.length && hits[k + 1].key === h.key) return;
      const nums = numbersIn(row, h.end, segEnd(k));
      emit(h.key, pickValue(h.key, nums, roles));
      // "U1-NA 22.0 ° 4.0 mm": one name, the angle and the distance side by side. The distance is taken only when it says "mm".
      const mate = DISTANCE_MATE[h.key];
      if (mate && !hits.some((x) => x.key === mate)) emit(mate, pickValue(mate, nums.filter((n) => n.unit === 'mm'), null));
    });
    // The numbers may be on the next row when this row holds only the name (cells read as separate lines).
    hits.forEach((h) => {
      if (found.some((r) => r.key === h.key && r.source === row.text.trim())) return;
      if (hits.length !== 1 || rows[i + 1] === undefined) return;
      const next = rows[i + 1];
      if (labelHits(next.text, false).length || headerRoles(next.text)) return;
      const nums = numbersIn(next, 0, next.text.length);
      if (!nums.length) return;
      const pick = pickValue(h.key, nums, roles);
      if (pick) {
        const ocr = avgConf(next, pick.start, pick.end);
        const confidence = Math.max(1, Math.min(100, Math.round(pick.base * 0.9 * (0.6 + 0.4 * (ocr / 100)))));
        found.push({ key: h.key, value: Math.round(pick.value * 100) / 100, unit: UNITS[h.key], confidence, level: levelOf(confidence), flags: pick.flags, source: `${row.text.trim()} ${next.text.trim()}`, verified: 'none', labelMatch: 'exact' });
      }
    });
  });

  return found;
}

export const parseCeph = (input: string | OcrLine[]): CephParse => finish(parseCephRaw(input));

function okAlone(key: CephKey, n: Num): boolean {
  const [lo, hi] = SANE[key];
  return n.value >= lo && n.value <= hi && (!n.unit || n.unit === UNITS[key]);
}

/** One reading per measurement: the most confident, a repeat of the same value adds trust; then ANB cross-check. */
export function finish(all: CephReading[]): CephParse {
  const best = new Map<CephKey, CephReading>();
  for (const key of CEPH_KEYS) {
    const list = all.filter((r) => r.key === key);
    if (!list.length) continue;
    const groups = new Map<number, CephReading[]>();
    for (const r of list) groups.set(r.value, [...(groups.get(r.value) ?? []), r]);
    let top: CephReading | null = null;
    for (const g of groups.values()) {
      const t = g.reduce((a, b) => (b.confidence > a.confidence ? b : a));
      const c = Math.min(100, t.confidence + 8 * (g.length - 1));
      const cand = { ...t, confidence: c, level: levelOf(c) };
      if (!top || cand.confidence > top.confidence) top = cand;
    }
    if (top) best.set(key, top);
  }

  const sna = best.get('sna');
  const snb = best.get('snb');
  const anb = best.get('anb');
  let derivedAnb: number | undefined;
  if (sna && snb) {
    const calc = Math.round((sna.value - snb.value) * 10) / 10;
    if (anb) {
      if (Math.abs(anb.value - calc) <= 0.6) {
        const c = Math.min(100, anb.confidence + 6);
        best.set('anb', { ...anb, confidence: c, level: levelOf(c) });
      } else {
        const c = Math.round(anb.confidence * 0.7);
        best.set('anb', { ...anb, confidence: c, level: levelOf(c), flags: [...anb.flags, 'inconsistent-anb'] });
      }
    } else if (calc >= SANE.anb[0] && calc <= SANE.anb[1]) derivedAnb = calc;
  }

  const readings = CEPH_KEYS.map((k) => best.get(k)).filter((r): r is CephReading => !!r);
  return { readings, derivedAnb, found: readings.length + (derivedAnb !== undefined ? 1 : 0), total: CEPH_KEYS.length };
}

/**
 * Put the readings of a second picture (or a second read of the same one) together with those found before. Per measurement: a verified
 * value is never replaced by an unverified one; between two of the same standing the more confident wins; when both are verified but
 * differ, the earlier one stays and the other becomes an alternative with a 'reread-mismatch' flag.
 */
export function mergeCephParses(base: CephParse | undefined, add: CephParse): CephParse {
  if (!base) return add;
  const rank = (r: CephReading) => (r.verified !== 'none' ? 1 : 0);
  const out = new Map<CephKey, CephReading>(base.readings.map((r) => [r.key, r]));
  for (const r of add.readings) {
    const have = out.get(r.key);
    if (!have) {
      out.set(r.key, r);
      continue;
    }
    if (Math.abs(have.value - r.value) < 0.05) {
      // the same value read twice: trust grows, keep the better-verified copy
      const keep = rank(r) > rank(have) || (rank(r) === rank(have) && r.confidence > have.confidence) ? r : have;
      const c = Math.min(100, Math.max(have.confidence, r.confidence) + 4);
      out.set(r.key, { ...keep, confidence: c, level: levelOf(c) });
      continue;
    }
    if (rank(r) > rank(have) || (rank(r) === rank(have) && r.confidence > have.confidence + 10)) {
      out.set(r.key, { ...r, alternatives: uniqueAlt([have.value, ...(r.alternatives ?? [])], r.value) });
    } else if (rank(have) === 1 && rank(r) === 1) {
      out.set(r.key, { ...have, flags: have.flags.includes('reread-mismatch') ? have.flags : [...have.flags, 'reread-mismatch'], alternatives: uniqueAlt([r.value, ...(have.alternatives ?? [])], have.value) });
    } else {
      out.set(r.key, { ...have, alternatives: uniqueAlt([r.value, ...(have.alternatives ?? [])], have.value) });
    }
  }
  const readings = CEPH_KEYS.map((k) => out.get(k)).filter((r): r is CephReading => !!r);
  const derivedAnb = add.derivedAnb ?? base.derivedAnb;
  const hasAnb = readings.some((r) => r.key === 'anb');
  return {
    readings,
    derivedAnb: hasAnb ? undefined : derivedAnb,
    found: readings.length + (!hasAnb && derivedAnb !== undefined ? 1 : 0),
    total: CEPH_KEYS.length,
    stats: add.stats ?? base.stats,
  };
}

function uniqueAlt(list: number[], not: number): number[] {
  const out: number[] = [];
  for (const v of list) if (Math.abs(v - not) >= 0.05 && !out.some((o) => Math.abs(o - v) < 0.05)) out.push(v);
  return out;
}
