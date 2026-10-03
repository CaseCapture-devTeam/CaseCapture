/**
 * BASELINE: how well the CURRENT readers (as they are in the app today) read the synthetic fixtures. This is a measurement, not a gate:
 * it never fails because accuracy is low. It fails only when the engine cannot run at all (no words read from a clean picture).
 * The numbers printed here are what the rewritten readers must beat.
 */
import { describe, expect, it } from 'vitest';
import { runCurrentCeph, runCurrentPatient } from './currentReaders';
import { listFixtures, loadTruth, nodeEngine, readFixture } from './harness';
import { addTally, emptyTally, percent, scoreCeph, scorePatient, type CephTruth, type Tally, type XrayTruth } from './scoring';

const fmt = (t: Tally, of?: number) => {
  const total = of ?? t.correct + t.wrong + t.missing;
  return `correct ${t.correct}/${total} (${percent(t.correct, total)})  wrong ${t.wrong}  missing ${t.missing}  spurious ${t.spurious}`;
};

const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n);

describe('baseline of the current readers', () => {
  const fixtures = listFixtures();
  const cephPics = fixtures.filter((f) => f.kind === 'picture' && f.truthPath && f.id.startsWith('ceph-'));
  const xrayPics = fixtures.filter((f) => f.kind === 'picture' && f.truthPath && f.id.startsWith('xray-'));

  it('the engine runs at all (a clean picture gives words)', async () => {
    const clean = fixtures.find((f) => f.id === 'ceph-dolphin-clean');
    expect(clean, 'fixtures are missing: run npm run ocr:fixtures').toBeDefined();
    const page = await readFixture(clean!.path);
    expect(page.words.length).toBeGreaterThan(20);
  });

  it('CEPH: current pass plan + current parser, per measurement', async () => {
    const byLayout = new Map<string, Tally>();
    const byVariant = new Map<string, Tally>();
    const all = emptyTally();
    let totalTruth = 0;
    let ms = 0;
    let passes = 0;
    const lines: string[] = [];
    for (const f of cephPics) {
      const truth = loadTruth<CephTruth>(f);
      const run = await runCurrentCeph(f.path);
      const score = scoreCeph(truth, run.result.readings);
      const n = truth.rows.filter((r) => r.key && r.value !== null).length;
      totalTruth += n;
      addTally(all, score.tally);
      addTally(byLayout.get(truth.layout) ?? byLayout.set(truth.layout, emptyTally()).get(truth.layout)!, score.tally);
      addTally(byVariant.get(truth.variant) ?? byVariant.set(truth.variant, emptyTally()).get(truth.variant)!, score.tally);
      ms += run.ms;
      passes += run.passes.length;
      lines.push(
        `${pad(f.id, 26)} ${pad(`${score.tally.correct}/${n} ok`, 9)} wrong ${score.tally.wrong} missing ${score.tally.missing} spurious ${score.tally.spurious}  ${Math.round(run.ms)} ms in ${run.passes.length} pass(es)` +
          (score.wrong.length ? `  WRONG: ${score.wrong.map((w) => `${w.key} ${w.got}/${w.want}`).join(', ')}` : ''),
      );
    }
    const out = [
      '',
      '=== BASELINE CEPH (current reader) ===',
      ...lines,
      '--- by layout ---',
      ...[...byLayout].map(([k, t]) => `${pad(k, 12)} ${fmt(t, t.correct + t.wrong + t.missing)}`),
      '--- by variant ---',
      ...[...byVariant].map(([k, t]) => `${pad(k, 12)} ${fmt(t, t.correct + t.wrong + t.missing)}`),
      `--- overall ---`,
      `values: ${fmt(all, totalTruth)}`,
      `average ${Math.round(ms / Math.max(1, cephPics.length))} ms per picture, ${(passes / Math.max(1, cephPics.length)).toFixed(1)} engine passes per picture, ${Math.round(ms / Math.max(1, passes))} ms per pass (wall time incl. image preparation)`,
    ];
    console.log(out.join('\n'));
    expect(cephPics.length).toBeGreaterThan(0);
  });

  it('PATIENT (X-ray header): current reader, per field', async () => {
    const byField = new Map<string, Tally>();
    const all = emptyTally();
    let ms = 0;
    let passes = 0;
    const lines: string[] = [];
    for (const f of xrayPics) {
      const truth = loadTruth<XrayTruth>(f);
      const run = await runCurrentPatient(f.path);
      const score = scorePatient(truth, Object.fromEntries(Object.entries(run.result.fields).map(([k, f]) => [k, f.value])));
      addTally(all, score.tally);
      for (const [field, status] of Object.entries(score.fields)) {
        const t = byField.get(field) ?? byField.set(field, emptyTally()).get(field)!;
        t[status as 'correct' | 'wrong' | 'missing']++;
      }
      ms += run.ms;
      passes += run.passes.length;
      lines.push(
        `${pad(f.id, 28)} ${Object.entries(score.fields).map(([k, v]) => `${k}:${v}`).join(' ')}  ${Math.round(run.ms)} ms in ${run.passes.length} pass(es)` +
          (score.tally.wrong ? `  GOT ${JSON.stringify(score.got)}` : ''),
      );
    }
    const total = all.correct + all.wrong + all.missing;
    console.log(
      [
        '',
        '=== PATIENT HEADER (current reader; the one it replaced scored 18/28 = 64%) ===',
        ...lines,
        '--- by field ---',
        ...[...byField].map(([k, t]) => `${pad(k, 8)} ${fmt(t)}`),
        '--- overall ---',
        `fields: ${fmt(all, total)}`,
        `average ${Math.round(ms / Math.max(1, xrayPics.length))} ms per picture, ${(passes / Math.max(1, xrayPics.length)).toFixed(1)} engine passes per picture, ${Math.round(ms / Math.max(1, passes))} ms per pass`,
      ].join('\n'),
    );
    expect(xrayPics.length).toBeGreaterThan(0);
    expect(nodeEngine().calls.length).toBeGreaterThan(0);
  });
});
