/**
 * What the app knows about the printed NORMS of each measurement, to tell the norm column of a report from the patient's column
 * and to check a row's arithmetic. Everything is taken from the norms of the Cephalometric widget (ceph.tool.ts, each with its
 * source there): every mean the widget lists (also the ones that depend on sex or age), the middle and the ends of a norm band,
 * and the spreads. Nothing is added here: reports of other programs print slightly different norms, so a match is only ever
 * evidence, never proof (see columns.ts), and `NEAR` says how far from a known norm a printed one may be and still count as a norm.
 */
import type { NormTable, NormValue } from '@/features/specialties/widgets/schema';
import { CEPH_SECTIONS } from '@/features/specialties/widgets/tools/ceph.tool';
import type { CephKey } from './model';

export interface NormInfo {
  /** Every mean (or band middle) the widget lists for this measurement. */
  means: number[];
  /** Band ends of range-style norms (low-high). */
  edges: number[];
  /** Spreads (standard deviations) the widget lists. */
  sds: number[];
}

const asValues = (raw: unknown): NormValue[] => {
  if (!raw || typeof raw !== 'object') return [];
  if ('general' in raw) {
    const t = raw as NormTable;
    return [t.general, ...t.rules.map((r) => r.norm)];
  }
  return [raw as NormValue];
};

export const NORMS: Partial<Record<CephKey, NormInfo>> = (() => {
  const out: Partial<Record<CephKey, NormInfo>> = {};
  for (const sec of CEPH_SECTIONS) {
    for (const f of sec.fields) {
      const values = asValues((f as { norm?: unknown }).norm);
      if (!values.length) continue;
      const info: NormInfo = { means: [], edges: [], sds: [] };
      for (const v of values) {
        if ('mean' in v) {
          info.means.push(v.mean);
          info.sds.push(v.sd);
        } else {
          info.means.push((v.low + v.high) / 2);
          info.edges.push(v.low, v.high);
        }
      }
      out[f.key as CephKey] = info;
    }
  }
  return out;
})();

/** How close (in the unit of the measurement) a printed number must be to a listed norm to be called "the norm". */
export const NORM_EXACT = 0.11;

/** Is `x` a norm the widget lists for this measurement (to the printed decimal)? */
export function isListedNorm(key: CephKey, x: number): boolean {
  const n = NORMS[key];
  return !!n && [...n.means, ...n.edges].some((m) => Math.abs(m - x) <= NORM_EXACT);
}

/** Distance from `x` to the nearest listed norm, in spreads (large when the measurement has no norm). */
export function normDistance(key: CephKey, x: number): number {
  const n = NORMS[key];
  if (!n) return Infinity;
  const sd = Math.max(0.5, ...n.sds, 1);
  return Math.min(...n.means.map((m) => Math.abs(m - x))) / sd;
}

/** Typical spread printed next to a norm (the largest the widget lists, with room for programs that print wider ones). */
export function maxSd(key: CephKey): number {
  const n = NORMS[key];
  return n && n.sds.length ? Math.max(...n.sds) * 1.6 : 12;
}
