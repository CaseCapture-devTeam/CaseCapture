/**
 * Scoring of a reading against a fixture's truth: per field "correct / wrong / missing" (and "spurious" for a value read where the
 * report prints none). Pure, so it is unit-tested in the normal suite and reused by whoever plugs a parser into the harness.
 */

export interface Tally {
  correct: number;
  wrong: number;
  missing: number;
  spurious: number;
}

export const emptyTally = (): Tally => ({ correct: 0, wrong: 0, missing: 0, spurious: 0 });

export function addTally(into: Tally, add: Partial<Tally>): Tally {
  into.correct += add.correct ?? 0;
  into.wrong += add.wrong ?? 0;
  into.missing += add.missing ?? 0;
  into.spurious += add.spurious ?? 0;
  return into;
}

export const percent = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : 'n/a');

// ---- ceph ------------------------------------------------------------------------------------------------------------------

export interface CephTruthRow {
  key: string | null;
  label: string;
  value: number | null;
}

export interface CephTruth {
  kind: 'ceph';
  id: string;
  layout: string;
  variant: string;
  tiltDeg?: number;
  rows: CephTruthRow[];
  values: Record<string, number>;
}

export interface CephScore {
  correct: string[];
  wrong: { key: string; got: number; want: number }[];
  missing: string[];
  /** A value read for a measurement whose cell is empty on the report. */
  spurious: { key: string; got: number }[];
  tally: Tally;
}

/** Tolerance: the printed value to one decimal (a misread decimal point or digit is wrong). */
const CEPH_TOLERANCE = 0.051;

export function scoreCeph(truth: CephTruth, readings: { key: string; value: number }[]): CephScore {
  const got = new Map(readings.map((r) => [r.key, r.value]));
  const score: CephScore = { correct: [], wrong: [], missing: [], spurious: [], tally: emptyTally() };
  for (const row of truth.rows) {
    if (!row.key) continue;
    const read = got.get(row.key);
    if (row.value === null) {
      if (read !== undefined) score.spurious.push({ key: row.key, got: read });
      continue;
    }
    if (read === undefined) score.missing.push(row.key);
    else if (Math.abs(read - row.value) <= CEPH_TOLERANCE) score.correct.push(row.key);
    else score.wrong.push({ key: row.key, got: read, want: row.value });
  }
  score.tally = { correct: score.correct.length, wrong: score.wrong.length, missing: score.missing.length, spurious: score.spurious.length };
  return score;
}

// ---- patient ---------------------------------------------------------------------------------------------------------------

export type PatientFieldName = 'name' | 'dob' | 'age' | 'gender' | 'fileNo';
export const PATIENT_FIELDS: PatientFieldName[] = ['name', 'dob', 'age', 'gender', 'fileNo'];

export interface XrayTruth {
  kind: 'xray';
  id: string;
  arrangement: string;
  fields: Partial<Record<PatientFieldName, string>>;
}

const squash = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const digits = (s: string) => (/\d+/.exec(s) ?? [''])[0];

export function sameField(field: PatientFieldName, want: string, got: string): boolean {
  if (field === 'age') return digits(want) !== '' && digits(want) === digits(got);
  return squash(want) === squash(got);
}

export interface PatientScore {
  fields: Partial<Record<PatientFieldName, 'correct' | 'wrong' | 'missing'>>;
  /** Fields the reader gave that the picture does not print (counted as spurious). */
  spurious: PatientFieldName[];
  got: Partial<Record<PatientFieldName, string>>;
  tally: Tally;
}

export function scorePatient(truth: XrayTruth, reading: Partial<Record<PatientFieldName, string>> | null): PatientScore {
  const got = reading ?? {};
  const out: PatientScore = { fields: {}, spurious: [], got: { ...got }, tally: emptyTally() };
  for (const f of PATIENT_FIELDS) {
    const want = truth.fields[f];
    const read = got[f];
    if (want === undefined) {
      if (read) {
        out.spurious.push(f);
        out.tally.spurious++;
      }
      continue;
    }
    if (!read) {
      out.fields[f] = 'missing';
      out.tally.missing++;
    } else if (sameField(f, want, read)) {
      out.fields[f] = 'correct';
      out.tally.correct++;
    } else {
      out.fields[f] = 'wrong';
      out.tally.wrong++;
    }
  }
  return out;
}
