import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from './builtinTree';
import { BRIDGE, BRIDGE_PARTS, GROUP_IDS, GROUPS, groupItems, groupOfRoot, groupOfSpecialty, itemKey, orderedGroups } from './groups';

const SIDES = ['findings', 'plan'] as const;
const rootsOf = (side: (typeof SIDES)[number]) => BUILTIN_TREE[side].map((n) => n.id);
/** The real root ids a group shows (the Bridge stands for its two parts). */
const realIds = (side: (typeof SIDES)[number], g: (typeof GROUP_IDS)[number], shown: (id: string) => boolean = () => true) =>
  groupItems(side, g, rootsOf(side), shown).flatMap((i) => (i.kind === 'bridge' ? [BRIDGE_PARTS[side].abutment, BRIDGE_PARTS[side].pontic] : [i.id]));

describe('display groups', () => {
  it.each(SIDES)('every built-in root of the %s tree is shown in exactly one group', (side) => {
    const all = GROUP_IDS.flatMap((g) => realIds(side, g));
    expect([...all].sort()).toEqual([...rootsOf(side)].sort());
    expect(new Set(all).size).toBe(all.length);
  });

  it('puts the roots where the owner asked, in the order he asked', () => {
    const keys = (side: (typeof SIDES)[number], g: (typeof GROUP_IDS)[number]) => groupItems(side, g, rootsOf(side), () => true).map(itemKey);
    expect(keys('findings', 'prostho')).toEqual(['crown', BRIDGE, 'missing', 'wear']);
    expect(keys('findings', 'resto')).toEqual(['caries', 'restoration', 'fractured', 'sensitive', 'discoloured', 'enamelDefect']);
    expect(keys('findings', 'endo')).toEqual(['pulp', 'rct']);
    expect(keys('findings', 'perio')).toEqual(['periodontal', 'recession', 'mobile']);
    expect(keys('findings', 'surgery')).toEqual(['impacted', 'extraction', 'trauma']);
    expect(keys('findings', 'ortho')).toEqual(['malposition', 'appliance']);
    expect(keys('findings', 'pedo')).toEqual(['developmental']);
    expect(keys('findings', 'other')).toEqual(['other']);
    expect(keys('plan', 'prostho')).toEqual(['crown', BRIDGE, 'veneer', 'onlay', 'postCore', 'denture', 'occlusalAdjust']);
    expect(keys('plan', 'resto')).toEqual(['restoration', 'fluoride', 'sealant', 'whitening', 'recontour']);
    expect(keys('plan', 'endo')).toEqual(['rct', 'retreatment', 'rootResection']);
    expect(keys('plan', 'perio')).toEqual(['scaling', 'perioSurgery', 'splint']);
    expect(keys('plan', 'surgery')).toEqual(['extraction', 'exposure', 'lesionSurgery', 'replant']);
    expect(keys('plan', 'ortho')).toEqual(['orthoMove']);
    expect(keys('plan', 'pedo')).toEqual(['pulpotomy', 'ssc', 'spaceMaintainer']);
    expect(keys('plan', 'other')).toEqual(['observe', 'other']);
  });

  it('merges the two bridge roots into ONE item, per side, and never lists them on their own', () => {
    for (const side of SIDES) {
      const items = groupItems(side, 'prostho', rootsOf(side), () => true);
      expect(items.filter((i) => i.kind === 'bridge')).toHaveLength(1);
      const own = items.flatMap((i) => (i.kind === 'root' ? [i.id] : []));
      expect(own).not.toContain(BRIDGE_PARTS[side].abutment);
      expect(own).not.toContain(BRIDGE_PARTS[side].pontic);
      expect(groupOfRoot(side, BRIDGE_PARTS[side].abutment)).toBe('prostho');
      expect(groupOfRoot(side, BRIDGE_PARTS[side].pontic)).toBe('prostho');
    }
  });

  it('keeps the Bridge while one of its parts is offered, and drops it when neither is (retired / hidden stay hidden)', () => {
    const only = (id: string) => (r: string) => r === id || !['bridgeAbutment', 'bridgePontic'].includes(r);
    expect(groupItems('plan', 'prostho', rootsOf('plan'), only('bridgePontic')).map(itemKey)).toContain(BRIDGE);
    expect(groupItems('plan', 'prostho', rootsOf('plan'), (r) => !['bridgeAbutment', 'bridgePontic'].includes(r)).map(itemKey)).not.toContain(BRIDGE);
    expect(groupItems('plan', 'resto', rootsOf('plan'), (r) => r !== 'sealant').map(itemKey)).not.toContain('sealant');
  });

  it('shows a root the table does not know (a dentist’s own) in Other, before the “Other (note)” root', () => {
    const roots = [...rootsOf('plan').filter((r) => r !== 'other'), 'u_own00001', 'other'];
    const keys = groupItems('plan', 'other', roots, () => true).map(itemKey);
    expect(keys).toEqual(['observe', 'u_own00001', 'other']);
    expect(groupOfRoot('plan', 'u_own00001')).toBe('other');
    expect(groupOfRoot('findings', 'u_own00001')).toBe('other');
    // and it is in no other group
    for (const g of GROUP_IDS.filter((x) => x !== 'other')) expect(groupItems('plan', g, roots, () => true).map(itemKey)).not.toContain('u_own00001');
  });

  it('marks the group of the case’s specialty and puts it first', () => {
    const pairs: [string, string | null][] = [
      ['prostho', 'prostho'], ['fullrehab', 'prostho'],
      ['resto', 'resto'], ['cosmetic', 'resto'], ['general', 'resto'],
      ['endo', 'endo'], ['perio', 'perio'], ['implant', 'implant'], ['surgery', 'surgery'],
      ['ortho', 'ortho'], ['aligner', 'ortho'], ['pedo', 'pedo'],
      ['oralmed', null], ['tmd', null], ['sleep', null], ['u_template', null], ['ortho~abc', 'ortho'],
    ];
    for (const [sp, g] of pairs) expect(groupOfSpecialty(sp), sp).toBe(g);
    expect(groupOfSpecialty(undefined)).toBeNull();
    expect(orderedGroups('endo')).toEqual(['endo', 'prostho', 'resto', 'perio', 'implant', 'surgery', 'ortho', 'pedo', 'other']);
    expect(orderedGroups(null)).toEqual([...GROUP_IDS]);
  });

  it('names every group in English and Arabic and gives it a specialty icon', () => {
    for (const g of GROUP_IDS) {
      expect(GROUPS[g].name.en).toBeTruthy();
      expect(GROUPS[g].name.ar).toMatch(/[؀-ۿ]/);
    }
    expect(GROUPS.prostho.name).toEqual({ en: 'Prosthodontics', ar: 'التركيبات' });
    expect(GROUPS.other.icon).toBe('general');
    expect(GROUPS.endo.icon).toBe('endo');
  });
});
