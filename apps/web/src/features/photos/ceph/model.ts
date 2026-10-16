/**
 * The data model of the ceph report reader: measurement keys, units, believable ranges, the readings and their flags. No parsing
 * lives here (so the page parser, the plain-text parser and the review dialog can all import it without circles).
 */
import type { Norm } from '@/features/specialties/widgets/schema';
import { CEPH_SECTIONS } from '@/features/specialties/widgets/tools/ceph.tool';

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
  | 'saddle' | 'articular' | 'gonial' | 'jarabakSum' | 'sGo' | 'nMe' | 'jarabakRatio'
  // Incisor relationship (copied by the orthodontic analysis)
  | 'overjet' | 'overbite';
export const CEPH_KEYS: readonly CephKey[] = [
  'sna', 'snb', 'anb', 'wits', 'fma', 'snmp', 'lafh', 'u1sn', 'impa', 'interincisal', 'nla', 'eUpper', 'eLower',
  'snd', 'u1na', 'u1naMm', 'l1nb', 'l1nbMm', 'occSn', 'fmia',
  'aNperp', 'pogNperp', 'coA', 'coGn', 'mmDiff', 'lafhMm',
  'facialAxis', 'facialDepth', 'lfhAngle', 'convexityMm', 'l1apog', 'convexityAngle', 'abPlane', 'yAxis', 'occPlaneFh', 'l1Occ', 'u1apog',
  'saddle', 'articular', 'gonial', 'jarabakSum', 'sGo', 'nMe', 'jarabakRatio',
  'overjet', 'overbite',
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
  | 'unit-unsure'
  /** A positive number for a measurement that can be negative: the minus sign may have been lost (two readings of the same picture lose it together). */
  | 'sign-unsure';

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

export const UNITS: Record<CephKey, CephReading['unit']> = {
  sna: '°', snb: '°', anb: '°', wits: 'mm', fma: '°', snmp: '°', lafh: '%', u1sn: '°', impa: '°', interincisal: '°', nla: '°', eUpper: 'mm', eLower: 'mm',
  snd: '°', u1na: '°', u1naMm: 'mm', l1nb: '°', l1nbMm: 'mm', occSn: '°', fmia: '°',
  aNperp: 'mm', pogNperp: 'mm', coA: 'mm', coGn: 'mm', mmDiff: 'mm', lafhMm: 'mm',
  facialAxis: '°', facialDepth: '°', lfhAngle: '°', convexityMm: 'mm', l1apog: 'mm', convexityAngle: '°', abPlane: '°', yAxis: '°', occPlaneFh: '°', l1Occ: '°', u1apog: 'mm',
  saddle: '°', articular: '°', gonial: '°', jarabakSum: '°', sGo: 'mm', nMe: 'mm', jarabakRatio: '%',
  overjet: 'mm', overbite: 'mm',
};

/** Believable values for a patient (tighter than what the form accepts); a number outside is a misread or another column. */
export const SANE: Record<CephKey, [number, number]> = {
  sna: [65, 100], snb: [60, 100], anb: [-12, 18], wits: [-16, 16], fma: [8, 55], snmp: [15, 60], lafh: [40, 70],
  u1sn: [70, 140], impa: [65, 125], interincisal: [90, 180], nla: [60, 140], eUpper: [-15, 15], eLower: [-15, 15],
  snd: [60, 95], u1na: [-5, 50], u1naMm: [-8, 16], l1nb: [0, 60], l1nbMm: [-6, 16], occSn: [0, 35], fmia: [40, 100],
  aNperp: [-12, 15], pogNperp: [-25, 15], coA: [70, 115], coGn: [95, 150], mmDiff: [10, 50], lafhMm: [50, 95],
  facialAxis: [75, 105], facialDepth: [75, 100], lfhAngle: [35, 60], convexityMm: [-8, 12], l1apog: [-8, 12], convexityAngle: [-25, 25], abPlane: [-15, 5], yAxis: [50, 75], occPlaneFh: [-5, 25], l1Occ: [-5, 45], u1apog: [-6, 12],
  saddle: [105, 145], articular: [125, 165], gonial: [105, 145], jarabakSum: [360, 430], sGo: [45, 100], nMe: [80, 150], jarabakRatio: [45, 85],
  overjet: [-10, 20], overbite: [-10, 15],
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

