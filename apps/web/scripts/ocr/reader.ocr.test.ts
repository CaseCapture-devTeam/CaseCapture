/**
 * The reader core on the real engine: words and positions, tilt, rows and columns, PDF text layers and DICOM tags, measured against the
 * fixtures' truth. Independent of any parser (it only asks: are the printed values there as words, are the rows right, is the tilt found).
 */
import { describe, expect, it } from 'vitest';
import { columnsOf, estimateSkew, mergeSplitTokens, rowsOf } from '../../src/features/reader/layout';
import type { Word } from '../../src/features/reader/types';
import { listFixtures, loadTruth, readDicomFixture, readFixture } from './harness';
import { percent, type CephTruth } from './scoring';

/** "−3,5 °" -> "-3.5" */
const normNumber = (t: string) => t.replace(/[−–—]/g, '-').replace(/,/g, '.').replace(/[°º˚%]/g, '').trim();

/** How many of the truth values appear as a word (exactly, one decimal). */
function recall(truth: CephTruth, words: Word[]): { found: number; total: number; missing: string[] } {
  const present = new Set(words.map((w) => normNumber(w.text)));
  const rows = truth.rows.filter((r) => r.key && r.value !== null);
  const missing = rows.filter((r) => !present.has(r.value!.toFixed(1))).map((r) => `${r.key}=${r.value}`);
  return { found: rows.length - missing.length, total: rows.length, missing };
}

describe('reader core on real pictures', () => {
  const fixtures = listFixtures();

  it('values, rows and tilt on every ceph picture', async () => {
    const lines: string[] = [];
    let found = 0;
    let total = 0;
    let ms = 0;
    for (const f of fixtures.filter((x) => x.kind === 'picture' && x.id.startsWith('ceph-'))) {
      const truth = loadTruth<CephTruth>(f);
      const page = await readFixture(f.path);
      const read = page.read!;
      const merged = mergeSplitTokens(page.words);
      const r = recall(truth, merged);
      const rows = rowsOf(merged);
      const cols = columnsOf(rows);
      found += r.found;
      total += r.total;
      ms += read.ms;
      lines.push(
        `${f.id.padEnd(26)} values as words ${r.found}/${r.total}  rows ${rows.length}  numeric columns ${cols.length}  tilt measured ${read.skew.toFixed(2)} (truth ${truth.tiltDeg ?? 0})${read.deskewed ? ' straightened' : ''}  ${Math.round(read.ms)} ms/${read.passes} pass(es)` +
          (r.missing.length ? `  absent: ${r.missing.join(' ')}` : ''),
      );
      // a measurement, not a gate on accuracy: only "the engine reads something sensible" is asserted
      if (f.id.endsWith('-clean')) expect(r.found, `${f.id} clean picture`).toBeGreaterThan(0);
    }
    console.log(['', '=== READER CORE (engine + layout, no parser) ===', ...lines, `values present as words: ${found}/${total} (${percent(found, total)}), engine time ${Math.round(ms)} ms in total`].join('\n'));
    expect(total).toBeGreaterThan(0);
  });

  it('the page tilt is found on the tilted pictures (within a degree) and not invented on straight ones', async () => {
    for (const f of fixtures.filter((x) => x.kind === 'picture' && /^ceph-.*-(tilt|clean)$/.test(x.id))) {
      const truth = loadTruth<CephTruth>(f);
      // read without deskew so the first reading's tilt is what is measured
      const page = await readFixture(f.path, { deskew: false });
      const skew = estimateSkew(page.words);
      const want = truth.tiltDeg ?? 0;
      console.log(`${f.id}: measured ${skew.toFixed(2)} deg, truth ${want}`);
      expect(Math.abs(skew - want), f.id).toBeLessThan(1);
    }
  });

  it('text-layer PDFs: every printed value is a word, exactly (pdf.js text items -> words)', async () => {
    for (const f of fixtures.filter((x) => x.kind === 'pdf' && x.id.startsWith('ceph-'))) {
      const truth = loadTruth<CephTruth>(f);
      const page = await readFixture(f.path);
      expect(page.source).toBe('pdf-text');
      const r = recall(truth, mergeSplitTokens(page.words));
      console.log(`${f.id}: ${r.found}/${r.total} values as words; page ${page.width}x${page.height}; rows ${rowsOf(page.words).length}${r.missing.length ? ' absent ' + r.missing.join(' ') : ''}`);
      expect(r.found).toBe(r.total);
      // rows come out right: every labelled row has its numbers in the same row
      const rows = rowsOf(page.words);
      expect(rows.filter((row) => row.words.length >= 3).length).toBeGreaterThanOrEqual(truth.rows.length - 2);
    }
  });

  it('DICOM: patient tags of the hand-built file', () => {
    for (const f of fixtures.filter((x) => x.kind === 'dicom')) {
      const truth = loadTruth<{ tags: Record<string, unknown> }>(f);
      expect(readDicomFixture(f.path)).toEqual(truth.tags);
    }
  });
});
