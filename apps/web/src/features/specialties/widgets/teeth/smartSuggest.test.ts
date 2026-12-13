import { describe, expect, it } from 'vitest';
import { flattenTree, mergeTrees, pathLabel } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { SUGGEST_RULES, planOffers, suggestPlan } from './smartSuggest';

const ids = (findings: string[], held: string[] = [], tree = BUILTIN_TREE) => suggestPlan({ teeth: [findings], tree, held }).map((s) => s.id);

describe('plan suggestions from the findings of a tooth', () => {
  const RULES: [string, string[]][] = [
    ['caries.deep', ['rct', 'restoration']],
    ['caries.initial', ['restoration']],
    ['caries', ['restoration']],
    ['restoration.defective', ['restoration.replace']],
    ['restoration.lost', ['restoration.replace']],
    ['restoration.overhang', ['restoration.replace']],
    ['pulp.necrosis', ['rct']],
    ['pulp.openApex', ['rct.apexification']],
    ['pulp.reversible', ['rct.pulpCap', 'restoration']],
    ['rct.inadequate', ['retreatment']],
    ['rct.periapical', ['retreatment']],
    ['rct.missedCanal', ['retreatment']],
    ['rct.separated', ['retreatment.retrieval']],
    ['rct.perforation', ['retreatment.perforationRepair']],
    ['rct.adequate', ['crown']],
    ['rct.post', ['crown']],
    ['rct', ['crown']],
    ['crown.defective', ['crown']],
    ['abutment.defective', ['bridgeAbutment']],
    ['pontic.defective', ['bridgePontic']],
    ['implant.periImplantitis', ['implant.periTreatment']],
    ['implant.mucositis', ['implant.periTreatment']],
    ['implant.failing', ['implant.removal']],
    ['implant.notRestored', ['crown.implantSupported']],
    ['missing', ['implant', 'bridgePontic', 'denture']],
    ['missing.extracted', ['implant', 'bridgePontic', 'denture']],
    ['impacted.full', ['extraction.surgical', 'exposure']],
    ['extraction', ['extraction']],
    ['extraction.simple', ['extraction.simple']],
    ['extraction.surgical.cyst', ['extraction.surgical.cyst']],
    ['extraction.retainedRoot', ['extraction']], // the plan tree has no such kind: the root
    ['fractured.root', ['extraction']],
    ['fractured.verticalRoot', ['extraction']],
    ['fractured.cusp', ['crown', 'restoration']],
    ['fractured', ['crown', 'restoration']],
    ['mobile.grade2', ['splint', 'scaling']],
    ['periodontal.pocket45', ['scaling']],
    ['periodontal.vertical', ['scaling', 'perioSurgery']],
    ['periodontal.furcation.grade2', ['scaling', 'perioSurgery']],
    ['recession.class1', ['perioSurgery.rootCoverage']],
    ['wear.erosion', ['crown', 'onlay']],
    ['discoloured.stain', ['whitening']],
    ['discoloured.nonVital', ['whitening.internal']],
    ['enamelDefect.mih', ['fluoride', 'restoration']],
    ['malposition.rotated', ['orthoMove']],
    ['developmental.retainedPrimary', ['extraction']],
    ['developmental.supernumerary', ['extraction']],
    ['trauma.avulsion', ['splint']],
    ['sensitive', ['fluoride.desensitising']],
  ];
  it.each(RULES)('%s gives %j', (finding, expected) => {
    expect(ids([finding])).toEqual(expected);
  });

  it('knows nothing about a finding without a rule (a plain crown, an implant, a bare developmental anomaly)', () => {
    for (const f of ['crown', 'crown.zirconia', 'implant', 'implant.restored', 'developmental.fused', 'appliance', 'other']) expect(ids([f]), f).toEqual([]);
  });

  it('every rule names a finding and plan options that exist in the built-in trees', () => {
    const findingIds = new Set(flattenTree(BUILTIN_TREE.findings).map((f) => f.id));
    for (const [finding, plans] of Object.entries(SUGGEST_RULES)) {
      expect(findingIds.has(finding), finding).toBe(true);
      for (const p of plans) expect(planOffers(BUILTIN_TREE, p), `${finding} to ${p}`).toBe(true);
    }
  });

  it('lists the options in rule order, once each, at most four', () => {
    const got = suggestPlan({ teeth: [['missing', 'caries.deep', 'wear']], tree: BUILTIN_TREE, held: [] });
    expect(got.map((s) => s.id)).toEqual(['implant', 'bridgePontic', 'denture', 'rct']);
    expect(got.map((s) => s.because)).toEqual(['missing', 'missing', 'missing', 'caries.deep']);
    // the same option from two findings is listed once
    expect(ids(['caries.deep', 'fractured'])).toEqual(['rct', 'restoration', 'crown']);
  });

  it('shows the bridge parts of a failed bridge as “New bridge”', () => {
    expect(suggestPlan({ teeth: [['abutment.defective']], tree: BUILTIN_TREE, held: [] })[0]).toMatchObject({ id: 'bridgeAbutment', newBridge: true });
    expect(suggestPlan({ teeth: [['missing']], tree: BUILTIN_TREE, held: [] }).find((s) => s.id === 'bridgePontic')).toMatchObject({ newBridge: false });
  });

  it('suggests nothing for a tooth with nothing recorded, and for several teeth when one of them has nothing', () => {
    expect(ids([])).toEqual([]);
    expect(suggestPlan({ teeth: [], tree: BUILTIN_TREE, held: [] })).toEqual([]);
    expect(suggestPlan({ teeth: [['caries'], []], tree: BUILTIN_TREE, held: [] })).toEqual([]);
  });

  it('for several teeth keeps only what fits EVERY tooth, with the reason of the first', () => {
    const got = suggestPlan({ teeth: [['caries.deep'], ['caries.dentine'], ['fractured']], tree: BUILTIN_TREE, held: [] });
    expect(got.map((s) => s.id)).toEqual(['restoration']);
    expect(got[0]!.because).toBe('caries.deep');
    expect(suggestPlan({ teeth: [['caries.deep'], ['missing']], tree: BUILTIN_TREE, held: [] })).toEqual([]);
    expect(suggestPlan({ teeth: [['missing'], ['missing.extracted']], tree: BUILTIN_TREE, held: [] }).map((s) => s.id)).toEqual(['implant', 'bridgePontic', 'denture']);
  });

  it('skips an option that is hidden or retired, an unknown one, and one the tooth already holds (or a kind of it)', () => {
    const retired = mergeTrees(BUILTIN_TREE, { plan: [{ id: 'rct', retired: true }, { id: 'restoration', children: [{ id: 'restoration.replace', retired: true }] }] });
    expect(ids(['caries.deep'], [], retired)).toEqual(['restoration']);
    expect(ids(['restoration.defective'], [], retired)).toEqual([]); // the only option is a retired kind
    expect(ids(['caries.deep'], ['rct'])).toEqual(['restoration']);
    expect(ids(['caries.deep'], ['rct.pulpCap', 'restoration.composite'])).toEqual([]); // a kind of each is already planned
    expect(ids(['rct'], ['crown.zirconia'])).toEqual([]);
    // a held ROOT does not cover a more specific suggestion
    expect(ids(['implant.notRestored'], ['crown'])).toEqual(['crown.implantSupported']);
    expect(planOffers(BUILTIN_TREE, 'nope.nothing')).toBe(false);
  });

  it('fills the list from the next rule when the first option is held, still up to four', () => {
    expect(ids(['missing'], ['implant'])).toEqual(['bridgePontic', 'denture']);
  });

  it('names the reason in the language of the screen (a finding’s short path, English and Arabic)', () => {
    const [s] = suggestPlan({ teeth: [['caries.deep']], tree: BUILTIN_TREE, held: [] });
    expect(pathLabel(BUILTIN_TREE.findings, undefined, s!.because, 'en')).toBe('Caries · deep');
    expect(pathLabel(BUILTIN_TREE.findings, undefined, s!.because, 'ar')).toBe('تسوس · عميق');
  });
});
