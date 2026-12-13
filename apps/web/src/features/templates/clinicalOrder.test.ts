import { describe, expect, it } from 'vitest';
import { defaultContentDoc } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { resolveSpecialty } from '@/features/content/merge';
import { effectiveWidgets, startClinical, type ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import type { CustomTemplate } from '@/storage/db';
import { setToolOn } from './clinicalOps';
import { upgradeClinicalOrder } from './diff';

/** The standard orthodontic tool list as it was before the cephalogram came first. */
const OLD = ['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity', 'teethPlan'];
const NEW = ['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan'];
const oldCfg = (): ClinicalConfig => startClinical(OLD);
const ids = (c: ClinicalConfig) => effectiveWidgets(c);

describe('a template that follows the old standard order', () => {
  it('the built-in list is the new order', () => {
    expect(BUILT_IN_SPECIALTIES.ortho!.widgets).toEqual(NEW);
  });

  it('swaps the cephalogram and the analysis when the dentist never reordered, and remembers the new standard', () => {
    const c = oldCfg();
    const out = upgradeClinicalOrder(c, 'ortho');
    expect(ids(out)).toEqual(NEW);
    expect(out.baseTools).toEqual(NEW);
    expect(c.baseTools).toEqual(OLD); // the input is never changed
  });

  it('keeps every setting of the two tools when they swap', () => {
    const c = oldCfg();
    c.tools = c.tools.map((t) => (t.id === 'orthoAnalysis' ? { ...t, hide: ['overjet'] } : t));
    const out = upgradeClinicalOrder(c, 'ortho');
    expect(out.tools.find((t) => t.id === 'orthoAnalysis')!.hide).toEqual(['overjet']);
    expect(ids(out)).toEqual(NEW);
  });

  it('swaps when the dentist switched one of the standard tools off (the others are still in the standard order)', () => {
    const out = upgradeClinicalOrder(setToolOn(oldCfg(), 'caseComplexity', false), 'ortho');
    expect(ids(out)).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'teethPlan']);
  });

  it('swaps when the dentist added a tool of their own at the end', () => {
    const out = upgradeClinicalOrder(setToolOn(oldCfg(), 'shade', true), 'ortho');
    expect(ids(out)).toEqual([...NEW, 'shade']);
  });

  it('leaves a list the dentist reordered alone, and only moves the remembered standard on', () => {
    const c = oldCfg();
    // the dentist moved the case complexity to the front
    c.tools = [c.tools[3]!, c.tools[0]!, c.tools[1]!, c.tools[2]!, c.tools[4]!];
    const mine = ids(c);
    expect(mine).toEqual(['caseComplexity', 'teeth', 'orthoAnalysis', 'ceph', 'teethPlan']);
    const out = upgradeClinicalOrder(c, 'ortho');
    expect(ids(out)).toEqual(mine);
    expect(out.baseTools).toEqual(NEW);
  });

  it('leaves a list alone when the dentist put the two tools in the OLD order on purpose after the standard moved on', () => {
    // remembered standard already new, the dentist's own order is the old one: nothing to do
    const c = startClinical(NEW);
    c.tools = [c.tools[0]!, c.tools[2]!, c.tools[1]!, c.tools[3]!, c.tools[4]!];
    const out = upgradeClinicalOrder(c, 'ortho');
    expect(out).toBe(c);
    expect(ids(out)).toEqual(OLD);
  });

  it('happens once: the result is left as it is the second time', () => {
    const once = upgradeClinicalOrder(oldCfg(), 'ortho');
    expect(upgradeClinicalOrder(once, 'ortho')).toBe(once);
  });

  it('is only for the specialty in the table', () => {
    const c = startClinical(['teeth', 'orthoAnalysis', 'ceph']);
    expect(upgradeClinicalOrder(c, 'endo')).toBe(c);
  });

  it('does not change a section without the pair (the cephalogram was never in it)', () => {
    const c = startClinical(['teeth', 'orthoAnalysis', 'caseComplexity']);
    expect(upgradeClinicalOrder(c, 'ortho')).toBe(c);
  });
});

describe('where a template becomes a specialty', () => {
  const row = (clinical: ClinicalConfig): CustomTemplate => ({ ...BUILT_IN_SPECIALTIES.ortho!, id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0, clinical, widgets: ids(clinical) });

  it('shows the new order for an untouched old list, and keeps a reordered list as the dentist left it', () => {
    expect(resolveSpecialty('ortho', null, [row(oldCfg())]).widgets).toEqual(NEW);
    const c = oldCfg();
    c.tools = [c.tools[0]!, c.tools[1]!, c.tools[3]!, c.tools[2]!, c.tools[4]!]; // the dentist moved the cephalogram after the case complexity
    expect(resolveSpecialty('ortho', null, [row(c)]).widgets).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'ceph', 'teethPlan']);
  });

  it('is one result per template revision', () => {
    const r = row(oldCfg());
    expect(resolveSpecialty('ortho', null, [r])).toBe(resolveSpecialty('ortho', null, [r]));
  });

  it('a published document with the old order reaches the app in the new one, and a stamped one keeps the owner’s order', () => {
    const doc = { ...defaultContentDoc(), version: 4, publishedAt: '2026-01-01T00:00:00.000Z' };
    doc.specialties.items.ortho!.widgets = [...OLD];
    expect(resolveSpecialty('ortho', doc, []).widgets).toEqual(NEW);
    const owned = { ...defaultContentDoc(), version: 5, publishedAt: '2026-01-01T00:00:00.000Z', orderRev: 1 };
    owned.specialties.items.ortho!.widgets = [...OLD];
    expect(resolveSpecialty('ortho', owned, []).widgets).toEqual(OLD);
  });
});
