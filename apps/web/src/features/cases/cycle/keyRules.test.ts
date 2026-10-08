import { describe, expect, it } from 'vitest';
import { walkOrder } from '@casecapture/shared';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { AUTO_KEY_MAX, KEY_THRESHOLD, SEVERE_FROM, SEVERITY_TABLE, leadsToMajor, pickAutoKeys, severityOf, toolKeyRank, toothKeyRank, type KeyCandidate } from './keyRules';

describe('the severity table', () => {
  const ids = new Set(walkOrder(BUILTIN_TREE.findings));

  it('names only options the built-in findings tree has, each once, with a rank from 0 to 100 and a reason in words', () => {
    for (const row of SEVERITY_TABLE) {
      expect(ids.has(row.id), row.id).toBe(true);
      expect(row.rank).toBeGreaterThanOrEqual(0);
      expect(row.rank).toBeLessThanOrEqual(100);
      expect(row.why.length).toBeGreaterThan(5);
    }
    expect(new Set(SEVERITY_TABLE.map((r) => r.id)).size).toBe(SEVERITY_TABLE.length);
  });

  it('covers the list the owner gave: deep caries, anything under pulp, a root canal treated tooth with a periapical lesion, a fracture with pulp exposure or a root fracture, impacted, mobility 3, peri-implantitis and a failing implant, a defective abutment or crown, a planned extraction, furcation and vertical bone loss, trauma', () => {
    const rank = (id: string) => toothKeyRank(id).rank;
    for (const id of ['caries.deep', 'pulp', 'pulp.reversible', 'pulp.necrosis', 'rct.periapical', 'fractured.crown.pulp', 'fractured.root', 'impacted.full', 'mobile.grade3', 'implant.periImplantitis', 'implant.failing', 'abutment.defective', 'crown.defective', 'extraction.simple', 'periodontal.furcation.grade2', 'periodontal.vertical', 'trauma.lateral']) {
      expect(rank(id), id).toBeGreaterThanOrEqual(KEY_THRESHOLD);
    }
  });

  it('uses the most specific row: a branch beats its root', () => {
    expect(severityOf('caries.deep')!.id).toBe('caries.deep');
    expect(severityOf('pulp.necrosis')!.rank).toBeGreaterThan(severityOf('pulp')!.rank);
    expect(severityOf('periodontal.furcation.grade3')!.id).toBe('periodontal.furcation.grade3');
    expect(severityOf('periodontal.furcation.grade1')!.id).toBe('periodontal.furcation');
    expect(severityOf('caries.initial')).toBeUndefined();
  });
});

describe('what is key by the rules', () => {
  it('is red (flagged) from rank 90 up: infected, hopeless or urgent things', () => {
    for (const id of ['pulp.acuteAbscess', 'fractured.verticalRoot', 'implant.failing', 'mobile.grade3', 'trauma.avulsion', 'rct.periapical']) expect(toothKeyRank(id).flag, id).toBe(true);
    for (const id of ['caries.deep', 'impacted', 'extraction.surgical', 'missing', 'pulp.reversible']) expect(toothKeyRank(id).flag, id).toBe(false);
    expect(SEVERE_FROM).toBe(90);
  });

  it('records that are only recorded are not key: small caries, slight mobility, a filling, a crown that is fine', () => {
    for (const id of ['caries.initial', 'caries.dentine', 'mobile.grade1', 'restoration.composite', 'crown.pfm', 'rct.adequate', 'fractured.enamel', 'wear.attrition', 'recession.class1', 'discoloured', 'implant.restored']) {
      expect(toothKeyRank(id).rank, id).toBeLessThan(KEY_THRESHOLD);
    }
  });

  it('an item that leads to a major treatment (root canal, retreatment, extraction, implant, bridge, gum surgery) is key even without a table row', () => {
    for (const id of ['missing', 'developmental.retainedPrimary', 'periodontal.vertical']) expect(leadsToMajor(id), id).toBe(true);
    expect(toothKeyRank('missing')).toMatchObject({ rank: 60, why: 'major' });
    for (const id of ['caries.initial', 'mobile.grade1', 'wear', 'discoloured', 'restoration.composite']) expect(leadsToMajor(id), id).toBe(false);
  });

  it('a finding a clinical tool proposes for the key findings is key; red when the tool flags it', () => {
    expect(toolKeyRank(false)).toMatchObject({ rank: 70, flag: false, why: 'tool' });
    expect(toolKeyRank(true)).toMatchObject({ rank: 92, flag: true });
  });

  it('what the dentist taught: "on" lifts an option to key (and wins a tie), "off" blocks it', () => {
    expect(toothKeyRank('caries.initial', 'on').rank).toBeGreaterThanOrEqual(KEY_THRESHOLD);
    expect(toothKeyRank('caries.initial', 'on').why).toBe('taught');
    expect(toothKeyRank('missing', 'on').rank).toBeGreaterThan(toothKeyRank('missing').rank);
    expect(toothKeyRank('caries.deep', 'off').blocked).toBe(true);
    expect(toolKeyRank(false, 'off').blocked).toBe(true);
    // teaching never turns a severe finding into a lesser one
    expect(toothKeyRank('mobile.grade3', 'on').rank).toBeGreaterThanOrEqual(toothKeyRank('mobile.grade3').rank);
  });
});

describe('choosing the key findings', () => {
  const cand = (ref: string, id: string, order: number, taught?: 'on' | 'off'): KeyCandidate => ({ ref, rank: toothKeyRank(id, taught), order });

  it('takes at most five, the highest rank first, and a tie goes to the one recorded first', () => {
    const list = [
      cand('a', 'caries.deep', 0),
      cand('b', 'pulp.necrosis', 1),
      cand('c', 'fractured.verticalRoot', 2),
      cand('d', 'implant.failing', 3),
      cand('e', 'mobile.grade3', 4),
      cand('f', 'trauma.avulsion', 5),
      cand('g', 'impacted', 6),
    ];
    const picked = pickAutoKeys(list);
    expect(picked.size).toBe(AUTO_KEY_MAX);
    expect([...picked].sort()).toEqual(['b', 'c', 'd', 'e', 'f']);
    // equal ranks: the earlier record wins
    const tie = pickAutoKeys(['x1', 'x2', 'x3', 'x4', 'x5', 'x6'].map((r, i) => cand(r, 'pulp.necrosis', i)));
    expect([...tie].sort()).toEqual(['x1', 'x2', 'x3', 'x4', 'x5']);
  });

  it('leaves out what is below the threshold and what the dentist blocked', () => {
    const picked = pickAutoKeys([cand('a', 'caries.initial', 0), cand('b', 'caries.deep', 1, 'off'), cand('c', 'caries.deep', 2)]);
    expect([...picked]).toEqual(['c']);
  });
});
