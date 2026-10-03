/**
 * BASELINE of the patient reader (the ceph reader is measured in cephAccuracy.ocr.test.ts; its old baseline was 97/220 values correct, 43 wrong, 80 missing, 20 spurious).
 * How well the CURRENT readers (as they are in the app today) read the synthetic fixtures. This is a measurement, not a gate:
 * it never fails because accuracy is low. It fails only when the engine cannot run at all (no words read from a clean picture).
 * The numbers printed here are what the rewritten readers must beat.
 */
import { describe, expect, it } from 'vitest';
import { runCurrentPatient } from './currentReaders';
import { listFixtures, loadTruth, nodeEngine, readFixture } from './harness';
import { addTally, emptyTally, percent, scorePatient, type Tally, type XrayTruth } from './scoring';

const fmt = (t: Tally, of?: number) => {
  const total = of ?? t.correct + t.wrong + t.missing;
  return `correct ${t.correct}/${total} (${percent(t.correct, total)})  wrong ${t.wrong}  missing ${t.missing}  spurious ${t.spurious}`;
};

const pad = (s: string, n: number) => (s + ' '.repeat(n)).slice(0, n);

describe('baseline of the current readers', () => {
  const fixtures = listFixtures();
  const xrayPics = fixtures.filter((f) => f.kind === 'picture' && f.truthPath && f.id.startsWith('xray-'));

  it('the engine runs at all (a clean picture gives words)', async () => {
    const clean = fixtures.find((f) => f.id === 'ceph-dolphin-clean');
    expect(clean, 'fixtures are missing: run npm run ocr:fixtures').toBeDefined();
    const page = await readFixture(clean!.path);
    expect(page.words.length).toBeGreaterThan(20);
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
