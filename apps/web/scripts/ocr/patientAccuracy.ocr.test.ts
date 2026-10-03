/**
 * ACCURACY GATE of the patient reader: the app's own `readPatient` (geometry-based key-value reading over the shared reader core) on
 * the real text engine, on every committed picture that carries patient details (the xray-* stamps, the card-* documents), the DICOM
 * file and the text-layer PDF. `npm run test:ocr -w @casecapture/web`.
 *
 * It prints, per fixture and per field, what was correct / wrong / missing / spurious, and how many values would be TICKED for the
 * dentist (labelled, confident, unflagged: see `isPreTickable`) and were wrong. That last number must be ZERO: nothing wrong is ever
 * filled with one tap. The totals reached are locked as thresholds below (raise them when the reader improves, never lower them).
 *
 * Baseline of the reader this one replaced, on the 8 xray-* fixtures: 18/28 fields correct (64%), 2 wrong, 8 missing, 1 spurious.
 */
import { describe, expect, it } from 'vitest';
import { isPreTickable, type FieldReading } from '../../src/features/photos/ocr';
import type { PatientField } from '../../src/features/photos/ocrParse';
import { HARNESS_NOW, patientNodeDeps, runCurrentPatient, sourceOfPath } from './currentReaders';
import { listFixtures, loadTruth, nodeEngine, type FixtureFile } from './harness';
import { PATIENT_FIELDS, addTally, emptyTally, percent, scorePatient, type Tally, type XrayTruth } from './scoring';
import { readPatient } from '../../src/features/photos/ocr';

const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n);

interface DicomTruth {
  kind: 'dicom';
  id: string;
  tags: { name: string; id: string; birthDate: string; sex: string; ageYears: number };
}

/** The truth of any fixture that carries patient details, in one shape. */
function patientTruth(f: FixtureFile): XrayTruth | null {
  if (!f.truthPath) return null;
  const t = loadTruth<XrayTruth | DicomTruth | { kind: string }>(f);
  if (t.kind === 'xray') return t as XrayTruth;
  if (t.kind === 'dicom') {
    const d = (t as DicomTruth).tags;
    const [y, m, day] = d.birthDate.split('-');
    return { kind: 'xray', id: f.id, arrangement: 'dicom-tags', fields: { name: 'Jane A Doe', dob: `${day}-${m}-${y}`, gender: d.sex === 'F' ? 'Female' : 'Male', age: `${d.ageYears} Y`, fileNo: d.id } };
  }
  return null;
}

interface Row {
  id: string;
  group: 'xray' | 'card' | 'file';
  statuses: Partial<Record<PatientField, 'correct' | 'wrong' | 'missing'>>;
  spurious: PatientField[];
  tally: Tally;
  ticked: number;
  tickedCorrect: number;
  tickedWrong: string[];
  got: Record<string, string>;
  ms: number;
  passes: number;
}

const FILE_IDS = new Set(['dicom-explicit', 'patient-report-textpdf']);

describe('patient reader accuracy (real engine)', () => {
  const fixtures = listFixtures().filter((f) => /^(xray-|card-)/.test(f.id) || FILE_IDS.has(f.id));

  it('reads every fixture; nothing wrong is ticked; the totals hold', async () => {
    const rows: Row[] = [];
    for (const f of fixtures) {
      const truth = patientTruth(f);
      if (!truth) continue;
      const trace: string[] = [];
      const run = await runCurrentPatient(f.path, { trace: (l) => trace.push(l), ...(process.env.PREP ? { binarize: process.env.PREP === 'adaptive' ? 'adaptive' as const : false as const } : {}) });
      if (process.env.TRACE) console.log([`[${f.id}]`, ...trace.map((l) => `  ${l}`)].join('\n'));
      const fields = run.result.fields;
      // a worked-out age is not something the picture said: it is not scored unless the picture really prints an age
      const values = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !(k === 'age' && v!.flags.includes('derived') && !truth.fields.age)).map(([k, v]) => [k, v!.value]));
      const score = scorePatient(truth, values);
      const ticked = (Object.values(fields) as FieldReading[]).filter(isPreTickable);
      const tickedWrong = ticked.filter((t) => score.fields[t.field] === 'wrong' || score.spurious.includes(t.field)).map((t) => `${t.field}=${t.value}`);
      rows.push({
        id: f.id,
        group: f.id.startsWith('xray-') ? 'xray' : f.id.startsWith('card-') ? 'card' : 'file',
        statuses: score.fields,
        spurious: score.spurious,
        tally: score.tally,
        ticked: ticked.length,
        tickedCorrect: ticked.length - tickedWrong.length,
        tickedWrong,
        got: values,
        ms: run.ms,
        passes: run.result.stats.passes,
      });
    }

    const byField = new Map<string, Tally>();
    const sum = (rs: Row[]) => rs.reduce((t, r) => addTally(t, r.tally), emptyTally());
    const lines = rows.map(
      (r) =>
        `${pad(r.id, 28)} ${Object.entries(r.statuses).map(([k, v]) => `${k}:${v}`).join(' ')}${r.spurious.length ? `  SPURIOUS ${r.spurious.join(',')}` : ''}  ticked ${r.ticked} (wrong ${r.tickedWrong.length})  ${Math.round(r.ms)} ms, ${r.passes} pass(es)` +
        (r.tally.wrong || r.tally.missing || r.tally.spurious ? `  GOT ${JSON.stringify(r.got)}` : ''),
    );
    for (const r of rows) {
      for (const [field, status] of Object.entries(r.statuses)) {
        const t = byField.get(field) ?? byField.set(field, emptyTally()).get(field)!;
        t[status as 'correct' | 'wrong' | 'missing']++;
      }
    }
    const fmt = (t: Tally) => {
      const total = t.correct + t.wrong + t.missing;
      return `correct ${t.correct}/${total} (${percent(t.correct, total)})  wrong ${t.wrong}  missing ${t.missing}  spurious ${t.spurious}`;
    };
    const all = sum(rows);
    const xray = sum(rows.filter((r) => r.group === 'xray'));
    const timed = rows.filter((r) => r.group !== 'file');
    const tickedAll = rows.reduce((n, r) => n + r.ticked, 0);
    const tickedWrong = rows.flatMap((r) => r.tickedWrong.map((w) => `${r.id}: ${w}`));
    const total = all.correct + all.wrong + all.missing;
    console.log(
      [
        '',
        '=== PATIENT READER (new) ===',
        ...lines,
        '--- by field (all fixtures) ---',
        ...PATIENT_FIELDS.map((f) => `${pad(f, 8)} ${fmt(byField.get(f) ?? emptyTally())}`),
        '--- overall ---',
        `all fixtures:  ${fmt(all)}`,
        `xray-* only:   ${fmt(xray)}   (the replaced reader: correct 18/28 (64%), wrong 2, missing 8, spurious 1)`,
        `ticked for the dentist: ${tickedAll} values, wrong AND pre-ticked: ${tickedWrong.length}${tickedWrong.length ? `  ${tickedWrong.join('; ')}` : ''}`,
        `average ${Math.round(timed.reduce((s, r) => s + r.ms, 0) / Math.max(1, timed.length))} ms and ${(timed.reduce((s, r) => s + r.passes, 0) / Math.max(1, timed.length)).toFixed(1)} engine passes per picture (replaced reader: 8087 ms, 6.0 passes)`,
      ].join('\n'),
    );

    // the gate: never a wrong value ticked
    expect(tickedWrong, 'wrong AND pre-ticked').toEqual([]);
    // locked totals (see the header: raise, never lower)
    expect(percent(all.correct, total)).toBeDefined();
    expect(all.correct / total).toBeGreaterThanOrEqual(THRESHOLDS.fieldsCorrect);
    expect(all.wrong).toBeLessThanOrEqual(THRESHOLDS.wrongAtMost);
    expect(xray.correct).toBeGreaterThanOrEqual(THRESHOLDS.xrayCorrectAtLeast);
    expect(Math.max(...timed.map((r) => r.passes))).toBeLessThanOrEqual(5);
    expect(nodeEngine().calls.length).toBeGreaterThan(0);
  });

  it('the DICOM file and the text PDF are exact and instant: no engine reading at all', async () => {
    for (const id of ['dicom-explicit', 'patient-report-textpdf']) {
      const f = fixtures.find((x) => x.id === id);
      expect(f, id).toBeDefined();
      const run = await runCurrentPatient(f!.path);
      expect(run.passes, `${id} engine passes`).toHaveLength(0);
      const fields = Object.values(run.result.fields) as FieldReading[];
      expect(fields.length).toBeGreaterThanOrEqual(4);
      expect(fields.every((x) => x.source === (id === 'dicom-explicit' ? 'dicom' : 'pdf'))).toBe(true);
    }
  });

  it('the Arabic fixtures also read when the app language is Arabic (the Arabic reader from the first pass)', async () => {
    for (const id of ['xray-04-arabic-rtl', 'card-04-arabic-card']) {
      const f = fixtures.find((x) => x.id === id);
      if (!f) continue;
      const truth = patientTruth(f)!;
      const r = await readPatient([sourceOfPath(f.path)], { now: HARNESS_NOW, lang: 'ar', deps: patientNodeDeps() });
      const values = Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v!.value]));
      const score = scorePatient(truth, values);
      console.log(`${id} (Arabic app): ${JSON.stringify(score.fields)} in ${r.stats.passes} pass(es), ${r.stats.ms} ms`);
      expect(score.tally.wrong, `${id} wrong`).toBe(0);
      expect(score.tally.correct, `${id} correct`).toBeGreaterThanOrEqual(2);
    }
  });
});

/** Totals reached (see the header): 56 of 58 fields (97%), 26 of 28 on the xray-* stamps, none wrong. */
const THRESHOLDS = { fieldsCorrect: 0.95, wrongAtMost: 0, xrayCorrectAtLeast: 26 };
