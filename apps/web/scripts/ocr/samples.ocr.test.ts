/**
 * `npm run ocr:samples`: read whatever the owner dropped in <repo root>/samples/ceph and <repo root>/samples/xray with the current
 * readers (ceph reports: the new pipeline, listing every value with how it was checked and its flags) and print a LOCAL report. Nothing is written, copied or committed (the folder is git-ignored: real patient data stays on this
 * machine). With empty or missing folders it only says how to use it.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { runCephPipeline, runCurrentPatient } from './currentReaders';
import { readDicomFixture, REPO_ROOT } from './harness';

const SAMPLES = join(REPO_ROOT, 'samples');
const files = (dir: string) => {
  const d = join(SAMPLES, dir);
  return existsSync(d) ? readdirSync(d).filter((f) => /\.(png|jpe?g|webp|pdf|dcm)$/i.test(f)).sort().map((f) => join(d, f)) : [];
};

describe('owner samples (local report only)', () => {
  const ceph = files('ceph');
  const xray = files('xray');

  it('reports on samples/ceph and samples/xray', async () => {
    if (!ceph.length && !xray.length) {
      console.log(
        `\nNo sample files found. Put the ceph reports in ${join(SAMPLES, 'ceph')} and X-ray pictures in ${join(SAMPLES, 'xray')} (png, jpg, pdf, dcm), then run: npm run ocr:samples -w @casecapture/web\nThe folder is ignored by git: nothing you put there is ever committed.`,
      );
      return;
    }
    const out: string[] = ['', `=== OWNER SAMPLES (local, not saved anywhere) ===`];
    for (const path of ceph) {
      const name = path.split(/[\\/]/).pop()!;
      try {
        const run = await runCephPipeline(path);
        const p = run.result;
        const how = p.stats?.textLayer ? 'PDF text layer' : `${run.passes.length} engine passes`;
        out.push(`[ceph] ${name}: ${p.found}/${p.total} measurements in ${Math.round(run.ms)} ms (${how})`);
        for (const r of p.readings) {
          out.push(`         ${r.key.padEnd(13)} ${String(r.value).padStart(7)} ${r.unit}  ${r.verified.padEnd(10)} ${r.labelMatch === 'fuzzy' ? 'fuzzy-name ' : ''}${r.flags.join(',')}${r.alternatives ? ' alternatives ' + r.alternatives.join('/') : ''}  | ${r.source}`);
        }
      } catch (e) {
        out.push(`[ceph] ${name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    for (const path of xray) {
      const name = path.split(/[\\/]/).pop()!;
      try {
        if (/\.dcm$/i.test(path)) {
          out.push(`[xray] ${name}: DICOM tags ${JSON.stringify(readDicomFixture(path))}`);
        } else {
          const run = await runCurrentPatient(path);
          out.push(`[xray] ${name}: ${run.result ? JSON.stringify(run.result.patient) : 'nothing found'} in ${Math.round(run.ms)} ms (${run.passes.length} passes)`);
        }
      } catch (e) {
        out.push(`[xray] ${name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    console.log(out.join('\n'));
  });
});
