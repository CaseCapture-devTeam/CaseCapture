/**
 * Readings of a whole report page: the table model (table.ts) turned into measurements, one per labelled row.
 *
 * For every labelled row the value cell is the cell of the column whose role is "value" (never the n-th number). The
 * candidates of the value cell (as read; a lost decimal point repaired; the degree sign read as "o"; a lost minus) and of the row's
 * norm / spread / deviation cells are solved TOGETHER: the combination that is inside the believable range, costs the fewest
 * repairs and satisfies value - norm = deviation (or (value - norm) / spread = deviation) wins. Arithmetic that holds on a unique
 * combination verifies the value (`verified: 'arith'`); everything else stays unverified until a second, independent reading of the
 * value cell agrees (`reconcile`). Pure: no DOM, no engine.
 */
import type { DocPage } from '@/features/reader/types';
import { DISTANCE_MATE, UNIT_MATES } from './labels';
import { SANE, UNITS, type CephBox, type CephFlag, type CephKey, type CephLevel, type CephReading } from './model';
import { isListedNorm, normDistance } from './norms';
import { numberCandidates, type Cell, type NumberCand, digitBox } from './numbers';
import { buildTable, type Box, type Table, type TableRow } from './table';

const levelOf = (c: number): CephLevel => (c >= 70 ? 'high' : c >= 50 ? 'medium' : 'low');
const round2 = (v: number) => Math.round(v * 100) / 100;
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/** Everything the second reading needs to know about one reading. */
export interface Probe {
  /** Index into `readings`. */
  reading: number;
  /** Where the DIGITS of the value cell are (page pixels), a unit mark left out. */
  rect: { x: number; y: number; w: number; h: number };
  /** The numbers of the same row as read, for the arithmetic check of a re-read value. */
  norm?: number;
  dev?: number;
  sd?: number;
  /** Everything the cell could hold, as read first. */
  candidates: number[];
}

export interface PageParse {
  readings: CephReading[];
  probes: Probe[];
  table: Table;
  /** Bounding box of the table in page pixels (header and data rows), or null. */
  box: Box | null;
}

const pad = (b: Box, p: number): CephBox => ({ x: Math.max(0, b.x0 - p), y: Math.max(0, b.y0 - p), w: b.x1 - b.x0 + 2 * p, h: b.y1 - b.y0 + 2 * p });

interface Opt {
  value: number;
  cost: number;
}

/** Whether the arithmetic of a row holds for these three numbers (value - norm = deviation, or the z-score form). */
export function arithmeticHolds(value: number, norm: number, dev: number, sd?: number): boolean {
  if (near(value - norm, dev, 0.16)) return true;
  if (sd && sd > 0 && near((value - norm) / sd, dev, 0.12 + 0.1 / sd)) return true;
  return false;
}

interface Combo {
  v: Opt;
  n?: Opt;
  d?: Opt;
  cost: number;
  arith: boolean;
}

const optsOf = (cell: Cell, decimalColumn: boolean, exact: boolean, signedColumn = false): Opt[] => {
  const cands: NumberCand[] = numberCandidates(cell.num, { decimalColumn, signRepair: !exact, signedColumn });
  return exact ? cands.slice(0, 1).map((c) => ({ value: c.value, cost: 0 })) : cands.map((c) => ({ value: c.value, cost: c.cost }));
};

export interface Resolved {
  key: CephKey;
  unitUnsure?: CephKey;
  drop?: boolean;
}

/** Decide between a measurement and its same-name mate in the other unit (LAFH % / mm, U1-NA ° / mm). */
export function resolveUnitFor(key: CephKey, o: { unit?: string; norm?: number; label: string; value: number }): Resolved {
  const mate = UNIT_MATES[key];
  const cellUnit = o.unit;
  if (!mate) return cellUnit && cellUnit !== UNITS[key] ? { key, drop: true } : { key };
  if (cellUnit) {
    if (cellUnit === UNITS[key]) return { key };
    if (cellUnit === UNITS[mate]) return { key: mate };
    return { key, drop: true };
  }
  const l = o.label.toLowerCase();
  const wantMm = /\(\s*mm\s*\)|\bmm\b|distance|\bdist\b|linear/.test(l);
  const wantPct = /%|ratio|prozent|\/\s*n\s*-?\s*me/.test(l);
  const wantDeg = /°|\bdeg\b|angle|winkel/.test(l);
  const isUnit = (k: CephKey, u: string) => UNITS[k] === u;
  if (wantMm) return { key: isUnit(key, 'mm') ? key : mate };
  if (wantPct) return { key: isUnit(key, '%') ? key : mate };
  if (wantDeg) return { key: isUnit(key, '°') ? key : mate };
  // the norm printed on the row tells which one it is
  if (o.norm !== undefined) {
    const a = normDistance(key, o.norm);
    const b = normDistance(mate, o.norm);
    if (Math.min(a, b) <= 1.5 && Math.abs(a - b) >= 2) return { key: a < b ? key : mate };
  }
  // the value itself fits only one of the two ranges
  const inRange = (k: CephKey, x: number) => x >= SANE[k][0] && x <= SANE[k][1];
  const x = o.value;
  const fitKey = inRange(key, x) || inRange(key, x / 10);
  const fitMate = inRange(mate, x) || inRange(mate, x / 10);
  if (fitKey && !fitMate) return { key };
  if (fitMate && !fitKey) return { key: mate };
  return { key, unitUnsure: mate };
}

function resolveUnit(key: CephKey, v: Cell, n: Cell | null, label: string): Resolved {
  return resolveUnitFor(key, { unit: v.num.unit, norm: n && !n.range ? n.num.value : undefined, label, value: v.num.value });
}

export interface PageParseOptions {
  /** Words come from a real PDF text layer: no misreading, no repairs. */
  exact?: boolean;
}

/** Readings of one page of words (pictures or text layer). */
export function parsePageWords(page: Pick<DocPage, 'words' | 'source' | 'width' | 'height'>, options: PageParseOptions = {}): PageParse {
  const exact = options.exact ?? page.source === 'pdf-text';
  const table = buildTable(page.words);
  const readings: CephReading[] = [];
  const probes: Probe[] = [];

  const colsOf = (tr: TableRow, role: string): number[] => tr.roles.map((r, i) => (r === role ? i : -1)).filter((i) => i >= 0);

  for (const tr of table.rows) {
    if (!tr.match || tr.isHeader) continue;
    const valueCols = colsOf(tr, 'value');
    if (!valueCols.length) continue;
    const vi = valueCols[0];
    const vCell = tr.cells[vi];
    if (!vCell || vCell.range) continue; // empty or unreadable cell: nothing to report (never a shifted column)
    const nCell = colsOf(tr, 'norm').map((i) => tr.cells[i]).find(Boolean) ?? null;
    const dCell = colsOf(tr, 'dev').map((i) => tr.cells[i]).find(Boolean) ?? null;
    const sCell = colsOf(tr, 'sd').map((i) => tr.cells[i]).find(Boolean) ?? null;

    const res = resolveUnit(tr.match.key, vCell, nCell, tr.label);
    if (res.drop) continue;
    const key = res.key;
    const [lo, hi] = SANE[key];

    const decimalOf = (i: number) => table.columns[i]?.decimal ?? false;
    const vOpts = optsOf(vCell, decimalOf(vi), exact).filter((o) => o.value >= lo && o.value <= hi);
    if (!vOpts.length) continue;
    const nCol = nCell ? tr.cells.indexOf(nCell) : -1;
    const dCol = dCell ? tr.cells.indexOf(dCell) : -1;
    const nOpts = nCell && !nCell.range ? optsOf(nCell, decimalOf(nCol), exact) : [];
    const dOpts = dCell && !dCell.range ? optsOf(dCell, decimalOf(dCol), exact, table.columns[dCol]?.signed ?? false) : [];
    // a "mean ± sd" norm cell carries its own spread
    const sd = sCell && !sCell.range ? sCell.num.value : nCell?.sd ? nCell.sd.value : undefined;

    const combos: Combo[] = [];
    for (const v of vOpts) {
      for (const n of nOpts.length ? nOpts : [undefined]) {
        for (const d of dOpts.length ? dOpts : [undefined]) {
          let cost = v.cost + (n?.cost ?? 0) + (d?.cost ?? 0);
          let arith = false;
          if (n && isListedNorm(key, n.value)) cost -= 0.2;
          if (n && d) {
            arith = arithmeticHolds(v.value, n.value, d.value, sd);
            cost += arith ? -1.2 : 0.4;
          }
          combos.push({ v, n, d, cost, arith });
        }
      }
    }
    combos.sort((a, b) => a.cost - b.cost);
    const best = combos[0];
    const fits = combos.filter((c) => c.arith);
    const arithOk = best.arith && fits.filter((c) => c.cost <= best.cost + 0.5).every((c) => Math.abs(c.v.value - best.v.value) < 0.05) && (best.v.cost + (best.n?.cost ?? 0) + (best.d?.cost ?? 0)) <= 1.2;
    const altValues: number[] = [];
    for (const c of combos) if (Math.abs(c.v.value - best.v.value) >= 0.05 && !altValues.some((a) => Math.abs(a - c.v.value) < 0.05)) altValues.push(c.v.value);
    const alternatives = altValues.filter((a) => vOpts.some((o) => Math.abs(o.value - a) < 0.05 && o.cost < 0.7)).slice(0, 2);

    const flags: CephFlag[] = [];
    const repaired = best.v.cost > 0.2;
    if (!exact && tr.rolesGuessed) flags.push('column-guess');
    if (res.unitUnsure) flags.push('unit-unsure');
    if (!exact && !nCell && !tr.rolesGuessed && isListedNorm(key, best.v.value) && vCell && table.columns[vi]?.roleFrom !== 'header') flags.push('equals-norm');
    if (!arithOk && alternatives.length && best.cost - (combos.find((c) => Math.abs(c.v.value - alternatives[0]) < 0.05)?.cost ?? 99) > -0.3) flags.push('ambiguous');
    const labelExact = tr.match.exact;
    if (!labelExact) flags.push('fuzzy-label');

    const verified: CephReading['verified'] = exact && !flags.length && labelExact ? 'exact-text' : arithOk ? 'arith' : 'none';
    let confidence = verified === 'exact-text' ? 98 : arithOk ? 92 - (repaired ? 4 : 0) : repaired ? 55 : 72;
    confidence *= 0.75 + 0.25 * (vCell.conf / 100);
    if (!labelExact) confidence = Math.min(confidence, 58);
    if (flags.length) confidence = Math.min(confidence, 58);
    confidence = Math.max(1, Math.min(100, Math.round(confidence)));

    const rowBox = pad({ x0: tr.row.x0, y0: tr.row.y0, x1: tr.row.x1, y1: tr.row.y1 }, 4);
    const reading: CephReading = {
      key,
      value: round2(best.v.value),
      unit: UNITS[key],
      confidence,
      level: levelOf(confidence),
      flags,
      source: tr.row.words.map((w) => w.text).join(' '),
      verified,
      labelMatch: labelExact ? 'exact' : 'fuzzy',
      ...(alternatives.length ? { alternatives } : {}),
      box: rowBox,
      cell: pad(vCell, 3),
      ...(res.unitUnsure ? { altKey: res.unitUnsure } : {}),
    };
    const db = digitBox(vCell);
    probes.push({
      reading: readings.length,
      rect: { x: db.x0, y: db.y0, w: db.x1 - db.x0, h: db.y1 - db.y0 },
      norm: best.n?.value,
      dev: best.d?.value,
      sd,
      candidates: vOpts.map((o) => o.value),
    });
    readings.push(reading);

    // "U1-NA 22.0 ° 4.0 mm": the angle and the distance of one name on one row (the distance only when it says so)
    const mate = DISTANCE_MATE[key];
    if (mate) void mate;
  }

  return { readings, probes, table, box: table.box };
}

/**
 * A positive number for a measurement that can be negative. A lost minus sign is lost in every reading of the same pixels, so two
 * agreeing readings do not prove the sign; only arithmetic that is not sign-symmetric does.
 */
export const signRisky = (r: Pick<CephReading, 'key' | 'value'>): boolean => SANE[r.key][0] < 0 && r.value > 0;

/** The reading, not verified, with the sign question raised (the negative value offered as an alternative). */
export function withSignDoubt(r: CephReading): CephReading {
  const c = Math.min(r.confidence, 55);
  return {
    ...r,
    flags: r.flags.includes('sign-unsure') ? r.flags : [...r.flags, 'sign-unsure'],
    alternatives: [-r.value, ...(r.alternatives ?? [])].filter((x, k, a) => a.indexOf(x) === k).slice(0, 2),
    confidence: c,
    level: levelOf(c),
  };
}

/** ANB = SNA - SNB across rows: when the three agree they verify one another; when they do not, ANB is flagged. */
export function crossCheckAnb(readings: CephReading[]): CephReading[] {
  const get = (k: CephKey) => readings.find((r) => r.key === k);
  const sna = get('sna');
  const snb = get('snb');
  const anb = get('anb');
  if (!sna || !snb || !anb) return readings;
  const calc = round2(sna.value - snb.value);
  const agree = Math.abs(anb.value - calc) <= 0.16;
  return readings.map((r) => {
    if (!['sna', 'snb', 'anb'].includes(r.key)) return r;
    if (agree) {
      if (r.verified === 'none' && r.flags.length === 0) return { ...r, verified: 'arith', confidence: Math.max(r.confidence, 86), level: levelOf(Math.max(r.confidence, 86)) };
      return r;
    }
    if (r.key === 'anb' && !r.flags.includes('inconsistent-anb')) {
      const c = Math.round(r.confidence * 0.7);
      return { ...r, flags: [...r.flags, 'inconsistent-anb'], confidence: c, level: levelOf(c) };
    }
    return r;
  });
}

/**
 * Compare the first reading of every value cell with a second, independent one (the "value sheet": all cells re-read at a good size,
 * digits only). `second[i]` belongs to `probes[i]`; null = the second reading found no number there.
 *  - same number: verified by two reads;
 *  - a different number: the first stays, the second becomes an alternative, and the reading is flagged `reread-mismatch` (never ticked)
 *    unless the row's arithmetic backs one of them clearly.
 */
export function reconcile(readings: CephReading[], probes: Probe[], second: (number | null)[]): CephReading[] {
  const out = readings.slice();
  probes.forEach((p, i) => {
    const s = second[i];
    const r = out[p.reading];
    if (s === null || s === undefined || !r) return;
    const digits = (x: number) => String(Math.abs(x).toFixed(3)).replace('.', '').replace(/0+$/, '').replace(/^0+/, '');
    if (near(s, r.value, 0.05)) {
      if (r.verified === 'none' && signRisky(r)) {
        out[p.reading] = withSignDoubt(r);
        return;
      }
      const keep = r.verified === 'none' ? 'two-reads' : r.verified;
      const c = Math.min(100, Math.max(r.confidence, 84) + 4);
      out[p.reading] = { ...r, verified: keep, confidence: c, level: levelOf(c) };
      return;
    }
    const arithOf = (x: number) => (p.norm !== undefined && p.dev !== undefined ? arithmeticHolds(x, p.norm, p.dev, p.sd) : null);
    const a1 = arithOf(r.value);
    const a2 = arithOf(s);
    const [lo, hi] = SANE[r.key];
    const s2ok = s >= lo && s <= hi;
    // the second reading fits the row's arithmetic and the first does not: the first was wrong
    if (a2 === true && a1 === false && s2ok) {
      out[p.reading] = { ...r, value: round2(s), verified: 'arith', alternatives: [r.value, ...(r.alternatives ?? [])].filter((x) => !near(x, s, 0.05)).slice(0, 2) };
      return;
    }
    // same digits, only the decimal point differs, and the arithmetic backs the first reading: both readers saw the same digits
    if (a1 === true && digits(s) === digits(r.value)) return;
    const alt = [s, ...(r.alternatives ?? [])].filter((x, k, arr) => !near(x, r.value, 0.05) && arr.findIndex((y) => near(y, x, 0.05)) === k).slice(0, 2);
    const flags = r.flags.includes('reread-mismatch') ? r.flags : [...r.flags, 'reread-mismatch' as CephFlag];
    const c = Math.min(r.confidence, 45);
    out[p.reading] = { ...r, flags, alternatives: alt, confidence: c, level: levelOf(c), verified: a1 === true ? 'arith' : 'none' };
  });
  return out;
}
