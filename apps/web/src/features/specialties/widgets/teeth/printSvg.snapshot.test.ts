/**
 * The exported tooth chart picture must never change by accident: the planned-treatment chart shares its geometry, and the
 * findings chart is already on dentists' slides. These are byte-for-byte snapshots of `toothChartSvg` for a rich chart, taken
 * BEFORE the geometry was shared (files under `__snapshots__/`). If one of them differs, the picture changed.
 */
import { describe, expect, it } from 'vitest';
import type { ToothChartData, ToothStatusId } from './model';
import { NUMBERING_SYSTEMS, PERMANENT_FDI, PRIMARY_FDI, type Dentition, type NumberingSystem } from './numbering';
import { toothChartSvg } from './printSvg';

/** The 13 statuses of the first release, in their first order: the snapshots below were taken with them, so later statuses are not added here (their pictures are tested in newRoots.test.ts). */
const TOOTH_STATUS_IDS: readonly ToothStatusId[] = ['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured', 'other'];

/** Every status appears somewhere, some teeth carry several, notes on "other", every tooth type and both arches. */
function richChart(system: NumberingSystem, dentition: Dentition): ToothChartData {
  const teeth: ToothChartData['teeth'] = {};
  const pool = dentition === 'permanent' ? PERMANENT_FDI : dentition === 'primary' ? PRIMARY_FDI : [...PERMANENT_FDI, ...PRIMARY_FDI];
  pool.forEach((fdi, i) => {
    if (i % 3 === 2) return; // leave a third of the teeth without a status
    const first = TOOTH_STATUS_IDS[i % TOOTH_STATUS_IDS.length] as ToothStatusId;
    const status = i % 5 === 0 ? [first, TOOTH_STATUS_IDS[(i + 4) % TOOTH_STATUS_IDS.length] as ToothStatusId] : [first];
    const uniq = [...new Set(status)].sort((a, b) => TOOTH_STATUS_IDS.indexOf(a) - TOOTH_STATUS_IDS.indexOf(b));
    teeth[fdi] = { status: uniq, ...(uniq.includes('other') ? { note: 'check <me> & "later"' } : {}) };
  });
  return { formatVersion: 1, system, dentition, teeth };
}

describe('toothChartSvg stays byte-identical', () => {
  for (const system of NUMBERING_SYSTEMS) {
    for (const dentition of ['permanent', 'mixed'] as const) {
      for (const lang of ['en', 'ar'] as const) {
        it(`${system} · ${dentition} · ${lang}`, async () => {
          await expect(toothChartSvg(richChart(system, dentition), lang).svg).toMatchFileSnapshot(`./__snapshots__/toothChart.${system}.${dentition}.${lang}.svg`);
        });
      }
    }
  }
  it('primary dentition and an empty chart', async () => {
    await expect(toothChartSvg(richChart('FDI', 'primary'), 'en').svg).toMatchFileSnapshot('./__snapshots__/toothChart.FDI.primary.en.svg');
    await expect(toothChartSvg({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} }, 'en').svg).toMatchFileSnapshot('./__snapshots__/toothChart.empty.svg');
  });
});
