/**
 * What is known in general about the tables of the programs dentists use, as DATA only: how to recognise a program from the text of
 * a page, the order its columns come in, how its norm and deviation cells are written, and header words that are special to it.
 *
 * These are priors from general knowledge of such reports, never the only evidence: the column classifier (columns.ts) and the
 * header words still decide, and a profile only nudges a close call. When the owner supplies real samples of a program, adjusting
 * (or adding) its entry here is the whole job. The fixtures in scripts/ocr/fixtures imitate these layouts.
 */
import type { Role } from './roles';

export type NormFormat = 'plain' | 'mean-sd' | 'range';
export type DevFormat = 'z-score' | 'difference' | 'stars' | 'none';

export interface ReportProfile {
  id: string;
  /** Tested on the joined, lower-case text of the page. Two or more hits make the profile "detected". */
  detect: RegExp[];
  /** Left to right, the roles of the NUMERIC columns this program prints (a prior for the column classifier). */
  columns: Role[];
  norm: NormFormat;
  dev: DevFormat;
  /** The program prints a picture column (a bell curve, a polygon) whose noise must not be taken for numbers. */
  graphicColumn?: boolean;
  /** The program prints group heading rows ("Maxilla to Cranial Base") with no numbers. */
  groupHeadings?: boolean;
  /** Header words special to this program, by role (added to the general vocabulary). */
  headerWords?: Partial<Record<Role, string[]>>;
}

export const PROFILES: readonly ReportProfile[] = [
  {
    id: 'dolphin',
    detect: [/\bstd\s*dev\b/, /\bdev\s*norm\b/, /\bsteiner\s*\/\s*downs\b/, /\bdolphin\b/, /\bmeasurement\s+value\s+norm\b/],
    columns: ['value', 'norm', 'sd', 'dev'],
    norm: 'plain',
    dev: 'stars',
    groupHeadings: true,
  },
  {
    id: 'webceph',
    detect: [/\bmean\s*[±+t]?\s*sd\b/, /\bseverity\b/, /\bresult\b.*\bmeaning\b/, /webceph/],
    columns: ['norm', 'value'],
    norm: 'mean-sd',
    dev: 'none',
  },
  {
    id: 'onyx',
    detect: [/\bsoll\b/, /\bistwert\b|\bist\b/, /\babweichung\b/, /onyx|audax/],
    columns: ['norm', 'value', 'dev'],
    norm: 'plain',
    dev: 'difference',
    groupHeadings: true,
    headerWords: { norm: ['soll'], value: ['ist'], dev: ['abweichung'] },
  },
  {
    id: 'nemoceph',
    detect: [/\bnorma\b/, /\bvalor\b/, /\bdesv\b/, /nemo/],
    columns: ['value', 'norm', 'sd', 'dev'],
    norm: 'plain',
    dev: 'difference',
    headerWords: { norm: ['norma', 'media'], value: ['valor', 'medida'], dev: ['desv', 'desviacion'], sd: ['d.e.', 'ds'] },
  },
  {
    id: 'xray-centre',
    detect: [/\bvalue\s+mean\s+sd\b/, /\bparameter\s+value\b/, /romexis|planmeca|vatech|ezceph|carestream|cs\s*imaging|cephalometric\s*parameters/],
    columns: ['value', 'norm', 'sd'],
    norm: 'plain',
    dev: 'none',
    graphicColumn: true,
  },
];

/** The profile whose detection words appear (at least two of them, or one for a profile that has only one strong word), if any. */
export function detectProfile(pageText: string): ReportProfile | null {
  const text = pageText.toLowerCase();
  let best: { p: ReportProfile; hits: number } | null = null;
  for (const p of PROFILES) {
    const hits = p.detect.filter((re) => re.test(text)).length;
    if (hits && (!best || hits > best.hits)) best = { p, hits };
  }
  return best && best.hits >= 2 ? best.p : null;
}
