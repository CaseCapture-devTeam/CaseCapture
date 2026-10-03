/**
 * `npm run ocr:samples`: read whatever the owner dropped in <repo root>/samples/ceph and <repo root>/samples/xray with the app's own
 * readers (the patient reader handles pictures, PDFs, DICOM files and .txt) and print a LOCAL report. Nothing is written, copied or
 * committed (the folder is git-ignored: real patient data stays on this machine). With empty or missing folders it only says how to use it.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import { parseCeph } from '../../src/features/photos/cephParse';
import { rowsOf } from '../../src/features/reader/layout';
import { runCurrentCeph, runCurrentPatient } from './currentReaders';
import { isPreTickable, type FieldReading } from '../../src/features/photos/ocr';
import { readFixture, REPO_ROOT } from './harness';

const SAMPLES = join(REPO_ROOT, 'samples');
const files = (dir: string) => {
  const d = join(SAMPLES, dir);
  return existsSync(d) ? readdirSync(d).filter((f) => /\.(png|jpe?g|webp|pdf|dcm|txt)$/i.test(f)).sort().map((f) => join(d, f)) : [];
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
        if (/\.pdf$/i.test(path)) {
          const page = await readFixture(path);
          const text = rowsOf(page.words).map((r) => r.words.map((w) => w.text).join(' ')).join('\n');
          const p = parseCeph(text);
          out.push(`[ceph] ${name}: PDF text layer, ${page.words.length} words -> ${p.found}/${p.total} measurements: ${p.readings.map((r) => `${r.key}=${r.value}`).join(' ')}`);
        } else {
          const run = await runCurrentCeph(path);
          const p = run.result;
          out.push(`[ceph] ${name}: ${p.found}/${p.total} measurements in ${Math.round(run.ms)} ms (${run.passes.length} passes): ${p.readings.map((r) => `${r.key}=${r.value}(${r.level})`).join(' ')}`);
        }
      } catch (e) {
        out.push(`[ceph] ${name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    for (const path of xray) {
      const name = path.split(/[\\/]/).pop()!;
      try {
        // the app's own patient reader: DICOM tags, PDF text layer, text, or a picture read by the engine
        const run = await runCurrentPatient(path);
        const fields = Object.values(run.result.fields) as FieldReading[];
        const shown = fields.map((f) => `${f.field}=${f.value} (${Math.round(f.confidence)}%, ${f.source}${f.flags.length ? `, ${f.flags.join('/')}` : ''}${isPreTickable(f) ? ', would be ticked' : ''})`);
        out.push(`[xray] ${name}: ${fields.length ? shown.join('  ') : 'nothing found'} in ${Math.round(run.ms)} ms (${run.result.stats.passes} passes)`);
      } catch (e) {
        out.push(`[xray] ${name}: could not be read (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    console.log(out.join('\n'));
  });
});
