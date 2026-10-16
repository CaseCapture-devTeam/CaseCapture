/**
 * Close-resemblance matching of measurement names, for labels the text reader garbled ("SN8", "5NA", "lMPA", "U1l-SN").
 *
 * The distance is an edit distance whose substitutions between look-alike characters (S/5, B/8, I/l/1, O/0, Z/2, G/6) are cheap.
 * A match is accepted only when it is clear: the best candidate is close enough for the length of the name AND a different
 * measurement is clearly further away (so "SN?" that could be SNB or SND is rejected). Measurements the app does not track but
 * that look like tracked ones (NL-NSL next to ML-NSL, "Z-angle") are in the competition as decoys: when a decoy wins, nothing matches.
 * Pure, no DOM.
 */
import type { CephKey } from './model';

/** Compact spellings (lower case, letters and digits only) of the names worth matching by resemblance. */
export const FUZZY_FORMS: Partial<Record<CephKey, string[]>> = {
  sna: ['sna', 'snaangle'],
  snb: ['snb', 'snbangle'],
  anb: ['anb', 'anbangle'],
  snd: ['snd'],
  wits: ['wits', 'witsappraisal', 'aobo'],
  fma: ['fma', 'fmpa', 'fhmp', 'mpfh', 'fmw', 'fhml'],
  snmp: ['snmp', 'mpsn', 'sngogn', 'gognsn', 'sngome', 'snml', 'mlnsl', 'nslml', 'mandibularplaneangle'],
  lafh: ['lafh', 'ansme', 'ansmenme', 'lfh', 'lowerfacialheight'],
  u1sn: ['u1sn', 'uisn', 'snu1', 'u1tosn', 'ok1nsl', 'upperincisorinclination'],
  impa: ['impa', 'l1mp', 'limp', 'md1mp', 'l1gome', 'uk1ml', 'l1tomp'],
  interincisal: ['interincisal', 'interincisalangle', 'interincisalwinkel', 'u1l1', 'uili', 'incisorangle', 'angulointerincisal'],
  nla: ['nla', 'nasolabial', 'nasolabialangle', 'nasolabialwinkel', 'nasolabial', 'angulonasolabial'],
  eUpper: ['upperlipeline', 'lselinie', 'upperliptoeplane', 'upperliptoeline'],
  overjet: ['overjet', 'sagittalefrontzahnstufe', 'resalte'],
  overbite: ['overbite', 'uberbiss', 'vertikalefrontzahnstufe', 'sobremordida'],
  eLower: ['lowerlipeline', 'lielinie', 'lowerliptoeplane', 'lowerliptoeline'],
};

/** Look-alikes of the tracked names that are NOT tracked (a close match to one of these is not a match). */
export const DECOY_FORMS: string[] = [
  'nlnsl', 'nlml', 'nlsn', 'zangle', 'pogtonb', 'pogoniontonb', 'convexity', 'ba', 'sgn', 'nsba', 'nsar', 'ngn', 'goangle', 'angleofconvexity',
  'upperlip', 'lowerlip', 'ulel', 'sn', 'mp', 'fh', 'nsl', 'ans', 'pns', 'nlnsl', 'u1na', 'l1nb', 'u1nb', 'l1na', 'uina', 'linb', 'u1pp', 'l1ml',
];

/** Characters a text reader confuses; cheap to swap. */
const GROUPS = ['s5', 'b8', 'il1|', 'o0q', 'z2', 'g6'];
const CHEAP = new Map<string, number>();
for (const g of GROUPS) for (const a of g) for (const b of g) if (a !== b) CHEAP.set(a + b, 0.3);

const subCost = (a: string, b: string) => (a === b ? 0 : (CHEAP.get(a + b) ?? 1));

/** Weighted edit distance between two compact strings. */
export function weightedDistance(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + subCost(a[i - 1], b[j - 1]));
    prev = cur;
  }
  return prev[m];
}

/** Letters and digits only, lower case (the characters a swap table works on). */
export const compact = (s: string): string => s.toLowerCase().replace(/[^a-z0-9|]/g, '');

/** How far a spelling of this length may be from a known one. */
const allowed = (len: number) => (len <= 4 ? 0.7 : len <= 8 ? 1.0 : 1.3);
/** How much further the second-best measurement must be than the best. */
const MARGIN = 0.6;

export interface FuzzyMatch {
  key: CephKey;
  /** The distance of the best spelling. */
  distance: number;
  /** 0..1, for ordering. */
  score: number;
}

export function fuzzyLabel(text: string): FuzzyMatch | null {
  const c = compact(text);
  if (c.length < 3 || c.length > 26) return null;
  const limit = allowed(c.length);
  const best = new Map<string, number>(); // key or 'decoy' -> best distance
  const consider = (id: string, form: string) => {
    if (Math.abs(form.length - c.length) > limit + 1) return;
    const d = weightedDistance(c, form);
    if (d < (best.get(id) ?? Infinity)) best.set(id, d);
  };
  for (const [key, forms] of Object.entries(FUZZY_FORMS)) for (const f of forms ?? []) consider(key, f);
  for (const f of DECOY_FORMS) consider('decoy', f);
  const ranked = [...best.entries()].sort((a, b) => a[1] - b[1]);
  if (!ranked.length) return null;
  const [id, d] = ranked[0];
  if (id === 'decoy' || d > limit) return null;
  const second = ranked[1]?.[1] ?? Infinity;
  if (second - d < MARGIN) return null;
  return { key: id as CephKey, distance: d, score: Math.max(0.1, 1 - d / (limit + 1)) };
}
