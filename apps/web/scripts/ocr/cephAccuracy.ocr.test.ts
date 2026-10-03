/**
 * ACCURACY of the ceph report reader (the new pipeline, real engine) on the committed fixtures and the text-layer PDFs.
 * Per picture and per layout / variant: correct, wrong, missing, spurious, and (the hard rule) values that are WRONG and PRE-TICKED.
 * Fails when a wrong value would be pre-ticked, or when the totals fall under the thresholds locked in below.
 * Run: npm run test:ocr -w @casecapture/web
 */
import { describe, expect, it } from 'vitest';
import { TUNING } from '../../src/features/photos/cephRead';
import { shouldPreTick } from '../../src/features/specialties/widgets/cephRead/review';
import { runCephPipeline } from './currentReaders';
import { listFixtures, loadTruth } from './harness';
import { percent, scoreCeph, type CephTruth } from './scoring';

interface Row {
  correct: number;
  wrong: number;
  missing: number;
  spurious: number;
  total: number;
  /** correct and pre-ticked */
  tickedOk: number;
  /** wrong and pre-ticked: must stay 0 */
  tickedWrong: number;
  /** read, wrong, but not pre-ticked (shown to the dentist as unsure) */
  flaggedWrong: number;
  /** spurious and pre-ticked: must stay 0 */
  tickedSpurious: number;
  ms: number;
  passes: number;
}
const zero = (): Row => ({ correct: 0, wrong: 0, missing: 0, spurious: 0, total: 0, tickedOk: 0, tickedWrong: 0, flaggedWrong: 0, tickedSpurious: 0, ms: 0, passes: 0 });
const add = (a: Row, b: Row) => {
  for (const k of Object.keys(a) as (keyof Row)[]) a[k] += b[k];
  return a;
};
const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n);
const line = (name: string, r: Row) =>
  `${pad(name, 24)} correct ${r.correct}/${r.total} (${percent(r.correct, r.total)})  ticked-ok ${r.tickedOk}  wrong ${r.wrong} (unticked ${r.flaggedWrong}, PRE-TICKED ${r.tickedWrong})  missing ${r.missing}  spurious ${r.spurious} (pre-ticked ${r.tickedSpurious})`;

/** What the run must reach (locked in from the measured results, with a small margin). */
export const THRESHOLDS = {
  /** correct / printed, all pictures (PDFs are counted apart) */
  picturesCorrect: 0.98, // reached 219/220 (99.5%)
  /** (correct + wrong-but-unticked) / printed: a value is either right or shown as unsure */
  picturesHandled: 0.99, // reached 100%
  /** pre-ticked and correct / printed: how much the dentist does not have to tick (reached 197/220 = 89%) */
  tickedShare: 0.8,
  /** every variant on its own (tilt and blur included) */
  variantCorrect: 0.95,
  pdfCorrect: 1,
};

describe('ceph reader accuracy (real engine)', () => {
  it('reads every ceph fixture', async () => {
    // a way to compare settings: CEPH_TUNE='{"tableLayout":"block"}' npm run test:ocr ...
    if (process.env.CEPH_TUNE) Object.assign(TUNING, JSON.parse(process.env.CEPH_TUNE));
    const fixtures = listFixtures().filter((f) => f.id.startsWith('ceph-') && f.truthPath && f.kind !== 'dicom');
    const byLayout = new Map<string, Row>();
    const byVariant = new Map<string, Row>();
    const pictures = zero();
    const pdfs = zero();
    const lines: string[] = [];
    for (const f of fixtures) {
      const truth = loadTruth<CephTruth>(f);
      const run = await runCephPipeline(f.path);
      const readings = run.result.readings;
      const score = scoreCeph(truth, readings);
      const row = zero();
      row.total = truth.rows.filter((r) => r.key && r.value !== null).length;
      row.correct = score.tally.correct;
      row.wrong = score.tally.wrong;
      row.missing = score.tally.missing;
      row.spurious = score.tally.spurious;
      const ticked = (key: string) => shouldPreTick(readings.find((r) => r.key === key)!, undefined);
      row.tickedOk = score.correct.filter(ticked).length;
      row.tickedWrong = score.wrong.filter((w) => ticked(w.key)).length;
      row.flaggedWrong = row.wrong - row.tickedWrong;
      row.tickedSpurious = score.spurious.filter((s) => ticked(s.key)).length;
      row.ms = run.ms;
      row.passes = run.passes.length;
      lines.push(
        `${pad(f.id, 24)} ${row.correct}/${row.total} ok, ticked ${row.tickedOk}  wrong ${row.wrong} (pre-ticked ${row.tickedWrong}) missing ${row.missing} spurious ${row.spurious}  ${(run.ms / 1000).toFixed(1)} s in ${row.passes} engine pass(es)` +
          (score.wrong.length ? `  WRONG: ${score.wrong.map((w) => `${w.key} ${w.got}/${w.want}`).join(', ')}` : '') +
          (score.missing.length ? `  MISSING: ${score.missing.join(',')}` : '') +
          (score.spurious.length ? `  SPURIOUS: ${score.spurious.map((s) => `${s.key}=${s.got}`).join(',')}` : ''),
      );
      add(f.kind === 'pdf' ? pdfs : pictures, row);
      for (const [map, k] of [[byLayout, truth.layout], [byVariant, truth.variant]] as const) add(map.get(k) ?? map.set(k, zero()).get(k)!, row);
      expect(row.tickedWrong, `${f.id}: a wrong value would be pre-ticked`).toBe(0);
      expect(row.tickedSpurious, `${f.id}: a value for an empty cell would be pre-ticked`).toBe(0);
    }
    const nPics = fixtures.filter((f) => f.kind === 'picture').length;
    console.log(
      [
        '',
        '=== CEPH ACCURACY (new pipeline, real engine) ===',
        ...lines,
        '--- by layout ---',
        ...[...byLayout].map(([k, r]) => line(k, r)),
        '--- by variant ---',
        ...[...byVariant].map(([k, r]) => line(k, r)),
        '--- overall ---',
        line('pictures', pictures),
        line('text-layer PDFs', pdfs),
        `pictures: correct or shown as unsure ${percent(pictures.correct + pictures.flaggedWrong, pictures.total)}; pre-ticked wrong ${pictures.tickedWrong}`,
        `average ${(pictures.ms / 1000 / Math.max(1, nPics)).toFixed(1)} s and ${(pictures.passes / Math.max(1, nPics)).toFixed(1)} engine passes per picture (Node, sharp; wall time)`,
      ].join('\n'),
    );
    expect(pictures.tickedWrong + pdfs.tickedWrong).toBe(0);
    expect(pictures.correct / pictures.total).toBeGreaterThanOrEqual(THRESHOLDS.picturesCorrect);
    expect((pictures.correct + pictures.flaggedWrong) / pictures.total).toBeGreaterThanOrEqual(THRESHOLDS.picturesHandled);
    expect(pictures.tickedOk / pictures.total).toBeGreaterThanOrEqual(THRESHOLDS.tickedShare);
    for (const [variant, r] of byVariant) expect(r.correct / r.total, variant).toBeGreaterThanOrEqual(variant === 'textpdf' ? THRESHOLDS.pdfCorrect : THRESHOLDS.variantCorrect);
    expect(pdfs.correct / pdfs.total).toBeGreaterThanOrEqual(THRESHOLDS.pdfCorrect);
  });
});
