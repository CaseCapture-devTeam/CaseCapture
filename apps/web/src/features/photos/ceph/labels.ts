/**
 * The names a measurement goes by on a printed report (English, German, Spanish), and `matchLabel`, which decides which measurement
 * a table cell of text names. Pure data and string functions: no DOM, no engine.
 *
 * Two ways to use the table:
 *  - `LABEL_RES` (global, searched inside a running line of text): the plain-text parser;
 *  - `matchLabel(text)` (the whole text of a label cell): the page parser. It reports whether the name matched EXACTLY (an alias covers
 *    most of the label) or only by close resemblance (`fuzzy.ts`); a fuzzy match is never pre-ticked.
 */
import type { CephKey } from './model';
import { fuzzyLabel } from './fuzzy';

const SEP = '\\s*[-/.]?\\s*';

// A tooth-to-line measurement is printed twice by most programs, once as an angle and once as a distance: the hint after the name says which.
export const MM_HINT = '[\\s(]*(?:mm|dist(?:ance)?|lin(?:ear)?)';
const toLine = (tooth: string, line: string) => `(?:${tooth})\\s*(?:to|[-/])\\s*${line}`;
const U1 = 'u\\s*1|ui|(?:upper|max(?:illary)?\\.?)\\s*incisor';
const L1 = 'l\\s*1|li|md\\s*1|(?:lower|mand(?:ibular)?\\.?)\\s*incisor';
const U1_NA = toLine(U1, 'na');
const L1_NB = toLine(L1, 'nb');
const NOT_ANGLE = '(?!\\s*(?:angle|\\(\\s*(?:deg|°)))';
const MP = '(?:mp|mand(?:ibular)?\\.?\\s*plane|go\\s*-?\\s*(?:me|gn)|ml)';
const E_PLANE = '(?:e[-\\s]*(?:line|plane|linie|ebene)|esthetic\\s*(?:plane|line)|aesthetic\\s*(?:plane|line)|ricketts)';

/** Aliases as regex sources, matched on lower-case text without accents. */
export const LABELS: Record<CephKey, string[]> = {
  sna: [`s${SEP}n${SEP}a`, 'sella[-\\s]*nasion[-\\s]*a'],
  snb: [`s${SEP}n${SEP}b`, 'sella[-\\s]*nasion[-\\s]*b'],
  anb: [`a${SEP}n${SEP}b`],
  wits: ['wits(?:\\s*appraisal)?', 'ao\\s*[-/]\\s*bo'],
  fma: [
    'fma', 'fmpa', 'fmw', 'fh\\s*[-/]\\s*mp', 'mp\\s*(?:to|[-/])\\s*fh', 'fh\\s*[-/]\\s*mandibular(?:\\s*plane)?', 'fh\\s*to\\s*mp', 'fh\\s*[-/]\\s*ml',
    'mand(?:ibular)?\\.?\\s*plane\\s*(?:to|[-/])\\s*fh', 'fh\\s*(?:to|[-/])\\s*mand(?:ibular)?\\.?\\s*plane', 'frankfort[-\\s]*mandibular(?:\\s*plane)?(?:\\s*angle)?',
    'fh\\s*[-/]\\s*go\\s*-?\\s*gn', 'angulo\\s*fh\\s*[-/]?\\s*(?:plano\\s*)?mandibular',
  ],
  snmp: [
    'sn\\s*[-/]\\s*mp', 'mp\\s*[-/]\\s*sn', 'sn\\s*[-/]\\s*go\\s*-?\\s*gn', 'gogn\\s*[-/]\\s*sn', 'sn\\s*[-/]\\s*go\\s*-?\\s*me', 'sn\\s*[-/]\\s*ml', 'sn\\s*[-/]\\s*mand(?:ibular)?(?:\\s*plane)?',
    'sn\\s*to\\s*(?:mp|go\\s*-?\\s*gn|mandibular\\s*plane)', 'sn\\s*[-/]\\s*gn\\s*-?\\s*go', 'ml\\s*[-/]\\s*nsl', 'nsl\\s*[-/]\\s*ml', 'ml\\s*[-/]\\s*sn',
    'mand(?:ibular)?\\.?\\s*plane\\s*(?:to|[-/])\\s*sn', 'sn\\s*(?:to|[-/])\\s*mand(?:ibular)?\\.?\\s*plane', 'mandibular\\s*plane\\s*angle', 'mp\\s*to\\s*sn',
    'plano\\s*mandibular\\s*(?:a|[-/])\\s*sn',
  ],
  lafh: [
    'lafh', 'ans\\s*-?\\s*me(?:\\s*[/]\\s*n\\s*-?\\s*me)?', 'lower\\s*(?:anterior\\s*)?(?:face|facial)\\s*height(?:\\s*ratio)?', 'lfh(?:\\s*[/]\\s*tfh)?', 'lafh\\s*[/]\\s*tafh',
    'altura\\s*facial\\s*inferior', 'untere\\s*gesichtsh[a-z]*',
  ],
  u1sn: [
    'u\\s*1\\s*[-/]\\s*sn', 'ui\\s*[-/]\\s*sn', 'u\\s*1\\s*to\\s*sn', 'sn\\s*[-/]\\s*u\\s*1', '(?:upper|max(?:illary)?\\.?)\\s*(?:incisor|1)\\s*(?:to|[-/])\\s*sn', 'u1\\s*[-/]\\s*sella',
    'upper\\s*incisor\\s*inclination', 'ok\\s*1\\s*[-/]\\s*nsl', 'ok\\s*1\\s*[-/]\\s*sn', 'incisivo\\s*superior\\s*(?:a|[-/])?\\s*sn', 'u1\\s*[-/]\\s*nsl',
  ],
  impa: [
    'impa', 'l\\s*1\\s*[-/]\\s*mp', 'li\\s*[-/]\\s*mp', 'l\\s*1\\s*to\\s*mp', 'l\\s*1\\s*[-/]\\s*go\\s*-?\\s*(?:me|gn)', 'md\\s*1\\s*[-/]\\s*mp', 'mp\\s*[-/]\\s*l\\s*1', '(?:lower|mand(?:ibular)?\\.?)\\s*(?:incisor|1)\\s*(?:to|[-/])\\s*mp',
    `(?:lower|mand(?:ibular)?\\.?)\\s*incisor\\s*(?:to|[-/])\\s*${MP}`, 'uk\\s*1\\s*[-/]\\s*ml', 'l\\s*1\\s*[-/]\\s*ml', 'incisor\\s*mandibular\\s*plane\\s*angle',
    'incisivo\\s*inferior\\s*(?:a|[-/])?\\s*(?:plano\\s*mandibular|mp)',
  ],
  interincisal: [
    'inter\\s*-?\\s*incis(?:al|or)(?:winkel|\\s*angle)?', 'interinzisalwinkel', 'angulo\\s*interincisal', 'u\\s*1\\s*[-/]\\s*l\\s*1', 'ui\\s*[-/]\\s*li', 'u\\s*1\\s*to\\s*l\\s*1', 'l\\s*1\\s*[-/]\\s*u\\s*1',
    'upper\\s*1\\s*(?:to|[-/])\\s*lower\\s*1(?:\\s*angle)?', 'incisor\\s*angle', 'ok\\s*1\\s*[-/]\\s*uk\\s*1',
  ],
  nla: [
    'nasolabial(?:winkel|\\s*angle)?', 'naso\\s*-?\\s*labial(?:\\s*angle)?', 'nla', '(?:cm|col(?:umella)?)\\s*[-/]\\s*sn\\s*[-/]\\s*ls', 'columella\\s*-?\\s*subnasale\\s*-?\\s*(?:upper\\s*lip|ls)',
    'angulo\\s*nasolabial',
  ],
  eUpper: [
    `(?:upper\\s*lip|ls|ul|oberlippe|labio\\s*superior)\\s*(?:to|[-/])\\s*${E_PLANE}`, 'upper\\s*lip\\s*\\(?ls\\)?\\s*(?:to|[-/])\\s*e[-\\s]*(?:line|plane)',
    `e[-\\s]*(?:line|plane)\\s*[-:/(]*\\s*(?:upper\\s*lip|ls)`, 'ls\\s*[-/]\\s*e(?![a-z])', 'ul\\s*[-/]\\s*e(?![a-z])', 'ricketts[^0-9\\n]{0,14}upper\\s*lip', 'labio\\s*superior',
  ],
  eLower: [
    `(?:lower\\s*lip|li|ll|unterlippe|labio\\s*inferior)\\s*(?:to|[-/])\\s*${E_PLANE}`, 'lower\\s*lip\\s*\\(?li\\)?\\s*(?:to|[-/])\\s*e[-\\s]*(?:line|plane)',
    `e[-\\s]*(?:line|plane)\\s*[-:/(]*\\s*(?:lower\\s*lip|li)`, 'li\\s*[-/]\\s*e(?![a-z])', 'll\\s*[-/]\\s*e(?![a-z])', 'ricketts[^0-9\\n]{0,14}lower\\s*lip', 'labio\\s*inferior',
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
  overjet: ['over\\s*-?\\s*jet', 'horizontal\\s*overlap', 'sagittale\\s*frontzahnstufe', 'resalte(?:\\s*horizontal)?'],
  overbite: ['over\\s*-?\\s*bite', 'vertical\\s*overlap', 'uberbiss', 'vertikale\\s*frontzahnstufe', 'sobremordida(?:\\s*vertical)?'],
  jarabakRatio: ['s\\s*-?\\s*go\\s*/\\s*n\\s*-?\\s*me', 'pfh\\s*/\\s*afh', 'posterior\\s*/\\s*anterior(?:\\s*(?:face|facial))?(?:\\s*height)?(?:\\s*ratio)?', 'jarabak\\s*ratio', '(?:face|facial)\\s*height\\s*ratio'],
};

export const LABEL_KEYS = Object.keys(LABELS) as CephKey[];

/** Measurements printed as an angle and a distance under one name. */
export const DISTANCE_MATE: Partial<Record<CephKey, CephKey>> = { u1na: 'u1naMm', l1nb: 'l1nbMm' };
/** The two measurements that share a name and differ in unit only (a number with no printed unit could be either). */
export const UNIT_MATES: Partial<Record<CephKey, CephKey>> = { u1na: 'u1naMm', u1naMm: 'u1na', l1nb: 'l1nbMm', l1nbMm: 'l1nb', lafh: 'lafhMm', lafhMm: 'lafh' };

export const LABEL_RES = Object.fromEntries(LABEL_KEYS.map((k) => [k, new RegExp(`(?<![a-z0-9])(?:${LABELS[k].join('|')})(?![a-z])`, 'gi')])) as Record<CephKey, RegExp>;

/** Lower-case, accents removed, typographic dashes and quotes made plain. */
export function normaliseLabel(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2212\u2013\u2014\u2012\u2010\u2011]/g, '-')
    .replace(/[º˚]/g, '°')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LabelMatch {
  key: CephKey;
  /** True when an alias covers most of the label; false for a close resemblance (`fuzzy.ts`). */
  exact: boolean;
  /** 0..1 */
  score: number;
}

/** Letters and digits only. */
const core = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');
/** Words that add nothing to a name ("angle", unit hints). */
const FILLER = /\((?:°|deg(?:rees?)?|mm|%|grad|prozent)\)|\b(?:angle|winkel|angulo|measurement|distance|dist)\b/g;

interface Hit {
  key: CephKey;
  start: number;
  end: number;
}

/** Every alias hit of every measurement inside a normalised text (longest first; overlapping weaker hits dropped). */
export function labelHitsIn(norm: string): Hit[] {
  const hits: Hit[] = [];
  for (const key of LABEL_KEYS) {
    const re = LABEL_RES[key];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm))) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key, start: m.index, end: m.index + m[0].length });
    }
  }
  hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: Hit[] = [];
  for (const h of hits) if (!kept.some((k) => h.start < k.end && h.end > k.start)) kept.push(h);
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * Which measurement does this label cell name? `null` when none (a heading, a measurement the app does not track, noise).
 * An alias that covers at least half of the label's letters and digits is an exact match; otherwise the close-resemblance matcher
 * (`fuzzy.ts`) may still find it, flagged as not exact.
 */
export function matchLabel(text: string): LabelMatch | null {
  const norm = normaliseLabel(text);
  if (!core(norm)) return null;
  const hits = labelHitsIn(norm);
  if (hits.length) {
    // the longest hit names the row; a second, different measurement in the same cell makes the cell too ambiguous to use
    const best = hits.reduce((x, y) => (y.end - y.start > x.end - x.start ? y : x));
    const distinct = new Set(hits.map((h) => h.key));
    const rest = core(norm.replace(FILLER, ' '));
    const covered = hits.map((h) => core(norm.slice(h.start, h.end))).join('');
    const share = rest.length ? Math.min(1, covered.length / rest.length) : 1;
    if (distinct.size === 1 && share >= 0.5) return { key: best.key, exact: true, score: share };
    if (distinct.size === 1) return { key: best.key, exact: false, score: share * 0.8 };
    // several measurements named in one cell ("SNA / SNB"): not a table row label
    return null;
  }
  const f = fuzzyLabel(norm);
  return f ? { key: f.key, exact: false, score: f.score } : null;
}
