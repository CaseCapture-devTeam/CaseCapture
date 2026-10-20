import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { startClinical } from '@/features/specialties/widgets/clinicalConfig';
import { setNorm } from '@/features/templates/clinicalOps';
import { pickSnapshot, sharedNormsOf, specialtyOf } from './body';
import type { SharedCase } from './store';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams } from './testKit';
import { forgetSeenMemory } from './seen';
import SharedCaseView from './SharedCaseView';

/**
 * The lead's own normal ranges go with a shared case: the colleague's screen says the lead's words ("Normal", "High") for a reading, not the words the standard
 * norms (or the colleague's own template) would give. SNA 86: Normal with the lead's 85 ± 2, High with the standard 82 ± 2.
 */

const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
const leadSp = { ...BUILT_IN_SPECIALTIES.endo!, clinical: setNorm(startClinical(BUILT_IN_SPECIALTIES.endo!.widgets), 'ceph', 'sna', { mean: 85, sd: 2 }) };
const widgets = { ceph: { formatVersion: 1, sna: 86 } };

/** The sample case with an SNA reading of 86, with (or without) the lead's norms in its shared copy, as the store hands it to a colleague. */
const sharedWith =
  (withNorms: boolean) =>
  (c: SharedCase): SharedCase => {
    const specialty = specialtyOf({ specialty: pickSnapshot(c.specialty), ...(withNorms ? { normRanges: sharedNormsOf(leadSp, widgets) } : {}) });
    return { ...c, body: { ...c.body, widgets }, specialty };
  };

const rowOf = (): string => {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="clinical-tools"] [data-tool="ceph"] [data-row]')];
  return rows.find((r) => /SNA/.test(r.textContent ?? ''))?.textContent ?? '';
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  forgetSeenMemory();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await setLanguage('en');
});

describe('a colleague reads the tools with the lead’s normal ranges', () => {
  it('reads SNA 86 as inside the lead’s 85 ± 2 and names whose ranges they are, once, under the section title', async () => {
    plugSampleStore(sharedWith(true));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    // the lead’s 85 ± 2 is the norm shown, and 86 is inside it: no “Protrusive maxilla”
    expect(rowOf()).toMatch(/85 ± 2/);
    expect(rowOf()).not.toMatch(/Protrusive/);
    const lines = h.all('[data-testid="norms-of-lead"]');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent).toMatch(/^Readings use Dr.? Sara Adel’s normal ranges$/);
    // inside the Clinical records fold, before the first tool
    const section = h.q('#team-clinical')!;
    const all = [...section.querySelectorAll('*')];
    expect(all.indexOf(section.querySelector('[data-testid="norms-of-lead"]')!)).toBeGreaterThan(-1);
    expect(all.indexOf(section.querySelector('[data-testid="norms-of-lead"]')!)).toBeLessThan(all.indexOf(section.querySelector('[data-tool]')!));
  });

  it('a copy from an older lead app (no norms) reads the standard norms as before: "High", and no line about ranges', async () => {
    plugSampleStore(sharedWith(false));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    expect(rowOf()).toMatch(/82 ± 2/);
    expect(rowOf()).toMatch(/Protrusive maxilla/);
    expect(h.q('[data-testid="norms-of-lead"]')).toBeNull();
  });

  it('no line when the lead’s ranges are the standard ones (an edit equal to the standard changes nothing)', async () => {
    const same = { ...BUILT_IN_SPECIALTIES.endo!, clinical: setNorm(startClinical(BUILT_IN_SPECIALTIES.endo!.widgets), 'ceph', 'sna', { mean: 82, sd: 2 }) };
    plugSampleStore((c) => ({ ...c, body: { ...c.body, widgets }, specialty: specialtyOf({ specialty: pickSnapshot(c.specialty), normRanges: { ceph: { sna: { norm: { mean: 82, sd: 2 } } }, ...sharedNormsOf(same, widgets) } }) }));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    expect(rowOf()).toMatch(/82 ± 2/);
    expect(rowOf()).toMatch(/Protrusive maxilla/);
    expect(h.q('[data-testid="norms-of-lead"]')).toBeNull();
  });

  it('is said in Arabic too', async () => {
    await setLanguage('ar');
    plugSampleStore(sharedWith(true));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    expect(h.q('[data-testid="norms-of-lead"]')!.textContent).toMatch(/^القراءات حسب المعدلات الطبيعية عند /);
  });
});
