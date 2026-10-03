/**
 * Which column of numbers is which, when the header does not say (it is cropped away, garbled, or names only some columns).
 *
 * Evidence per column, over the rows whose measurement is known:
 *  - norm column: its numbers equal norms the widget lists for those measurements, and are round (82.0, 2.0, 25.0: a patient's
 *    values are not); a "mean ± sd" or "a - b" cell is a norm by its form;
 *  - value column: numbers inside the believable range of the measurement, not round, not norms;
 *  - spread (sd) column: small positive numbers, never a listed norm;
 *  - deviation column: explicit plus signs, small, and the relation value - norm = deviation (or (value - norm) / sd = deviation).
 * Every assignment of roles to the columns is scored; the best must win by a margin, otherwise the result says it is a guess
 * (`guess: true`) and the readings taken from it are flagged `column-guess` and never pre-ticked.
 * Pure: it receives plain numbers, no DOM.
 */
import type { CephKey } from './model';
import { SANE } from './model';
import { isListedNorm, maxSd, normDistance } from './norms';
import type { ReportProfile } from './profiles';
import type { Role } from './roles';

export interface ColumnSample {
  key: CephKey;
  value: number;
  /** The cell printed an explicit plus sign. */
  plus: boolean;
  /** The cell is a "mean ± sd" cell (so it is a norm). */
  meanSd: boolean;
  /** The cell is an "a - b" range. */
  range: boolean;
}

export interface ColumnEvidence {
  index: number;
  /** One sample per row with a known measurement (null where the row has no number in this column). */
  samples: (ColumnSample | null)[];
}

export interface Classification {
  /** Role per column index. */
  roles: Role[];
  /** Best score minus the second best (0 when there is only one possibility). */
  margin: number;
  /** The margin is too small to trust: the roles are a guess. */
  guess: boolean;
}

const share = (xs: ColumnSample[], f: (s: ColumnSample) => boolean) => (xs.length ? xs.filter(f).length / xs.length : 0);
const isRound = (x: number) => Math.abs(x * 2 - Math.round(x * 2)) < 1e-6;

function roleScore(role: Role, xs: ColumnSample[]): number {
  if (!xs.length) return role === 'other' ? 0 : -0.5;
  const listed = share(xs, (s) => isListedNorm(s.key, s.value));
  const near = share(xs, (s) => normDistance(s.key, s.value) <= 1.5);
  const round = share(xs, (s) => isRound(s.value));
  const sane = share(xs, (s) => s.value >= SANE[s.key][0] && s.value <= SANE[s.key][1]);
  const plus = share(xs, (s) => s.plus);
  const meanSd = share(xs, (s) => s.meanSd);
  const range = share(xs, (s) => s.range);
  const small = share(xs, (s) => s.value > 0 && s.value <= maxSd(s.key));
  const tiny = share(xs, (s) => Math.abs(s.value) <= 6);
  switch (role) {
    case 'norm':
      return 3 * listed + near + 0.8 * round + 3 * meanSd - 2 * range - 1.5 * plus;
    case 'value':
      return 1.2 * (1 - round) + sane + 1.2 * (1 - listed) - 2 * meanSd - 2 * range - 1.5 * plus;
    case 'sd':
      return 2 * small + 0.6 * round - 3 * listed - 1.2 * plus - 2 * meanSd - 1 * (1 - tiny);
    case 'dev':
      return 3 * plus + 1.2 * tiny - 1.5 * round - 1 * listed - 2 * meanSd;
    case 'range':
      return 4 * range - 2 * (1 - range);
    default:
      return 0;
  }
}

function permutations<T>(items: T[], n: number): T[][] {
  if (n === 0) return [[]];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = items.slice(0, i).concat(items.slice(i + 1));
    for (const p of permutations(rest, n - 1)) out.push([items[i], ...p]);
  }
  return out;
}

/** How well value - norm = deviation (or the z-score form, with a spread column) holds over the rows, 0..1. */
function relationShare(rows: number, cols: ColumnEvidence[], v: number, n: number, d: number, s: number | null): number {
  let ok = 0;
  let seen = 0;
  for (let r = 0; r < rows; r++) {
    const a = cols[v].samples[r];
    const b = cols[n].samples[r];
    const c = cols[d].samples[r];
    if (!a || !b || !c) continue;
    seen++;
    const diff = a.value - b.value;
    if (Math.abs(diff - c.value) <= 0.16) ok++;
    else if (s !== null && cols[s].samples[r] && cols[s].samples[r]!.value > 0) {
      const sd = cols[s].samples[r]!.value;
      if (Math.abs(diff / sd - c.value) <= 0.12 + 0.1 / sd) ok++;
    }
  }
  return seen >= 2 ? ok / seen : 0;
}

/**
 * Roles for the columns. `fixed[i]` is a role already known from the header (kept as is). The unknown ones are chosen from
 * the roles not yet taken (a role is used once), plus 'other'.
 */
export function classifyColumns(cols: ColumnEvidence[], fixed: (Role | null)[], profile: ReportProfile | null): Classification {
  const rows = Math.max(0, ...cols.map((c) => c.samples.length));
  const unknown = cols.map((_, i) => i).filter((i) => !fixed[i]);
  const taken = new Set(fixed.filter(Boolean) as Role[]);
  const pool: Role[] = (['value', 'norm', 'sd', 'dev', 'range'] as Role[]).filter((r) => !taken.has(r));
  // pad with 'other' so every unknown column gets something
  const options: Role[] = [...pool, ...Array.from({ length: unknown.length }, () => 'other' as Role)];
  const xsOf = (i: number) => cols[i].samples.filter((s): s is ColumnSample => !!s);

  const assignments = unknown.length ? permutations(options, unknown.length) : [[]];
  const scored = assignments.map((assign) => {
    const roles: Role[] = cols.map((_, i) => (fixed[i] as Role | null) ?? 'other');
    unknown.forEach((ci, k) => (roles[ci] = assign[k]));
    let score = 0;
    unknown.forEach((ci, k) => (score += roleScore(assign[k], xsOf(ci))));
    // exactly one value column is needed
    const vi = roles.indexOf('value');
    const ni = roles.indexOf('norm');
    const di = roles.indexOf('dev');
    const si = roles.indexOf('sd');
    if (vi < 0) score -= 4;
    if (vi >= 0 && ni >= 0 && di >= 0) score += 3 * relationShare(rows, cols, vi, ni, di, si >= 0 ? si : null);
    if (profile) {
      const order: Role[] = roles.filter((r) => r !== 'other');
      const want = profile.columns.filter((r) => order.includes(r));
      if (order.length >= 2 && order.every((r, i) => r === want[i])) score += 0.7;
    }
    return { roles, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const distinct = scored.filter((s, i) => scored.findIndex((o) => o.roles.join() === s.roles.join()) === i);
  const best = distinct[0];
  const margin = distinct.length > 1 ? best.score - distinct[1].score : Infinity;
  // with every column named by the header there is nothing to guess; with a single unknown column and a single role left likewise
  const guess = unknown.length > 0 && margin < 1.0 && !(unknown.length === 1 && pool.length === 1);
  return { roles: best.roles, margin, guess };
}
