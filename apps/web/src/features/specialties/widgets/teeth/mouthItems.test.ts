import { describe, expect, it } from 'vitest';
import { TOOTH_OPTION_ID_RE, cleanMark, optionScope, toothOptionTreeSchema, walkOrder, type ContentDoc } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { standardToothTree } from '@/features/content/merge';
import { STARTER_TREATMENTS } from '@/features/cases/cycle/problemTreatments';
import { APP_BASE_TREE } from './appTree';
import { BUILTIN_TREE } from './builtinTree';
import { effectiveTreeOf } from './options.store';
import { groupItems } from './groups';
import { BOTH_ROOT_IDS, MOUTH_ROOTS, MOUTH_ROOT_IDS, buildMouthPicks, orderForSpecialty, wholeRootsOf, withMouthItems, withoutMouthItems } from './mouthItems';
import { ORTHO_GROUPS, orthoItem } from './orthoMouthCatalog';

const plan = (id: string) => getSpecialty(id).plan;
const ortho = () => buildMouthPicks({ plan: plan('ortho'), own: [], extra: [] });
const PLAN_ROWS = ['Appliance', 'Extractions', 'Anchorage', 'Special procedure', 'Additional dental TTT', 'Retention'];

describe('the orthodontic whole-mouth catalogue', () => {
  it('has the 13 groups of the owner, in order, and every item has an English and an Arabic name, a real mark and a plan row of the Orthodontics plan', () => {
    const groups = ORTHO_GROUPS.filter((g) => !g.alignerOnly);
    expect(groups.map((g) => g.en)).toEqual([
      'Appliance system', 'Extraction pattern', 'Space gaining', 'Anchorage', 'Expansion (transverse)', 'Growth modification', 'Vertical control',
      'Elastics & mechanics', 'Habits & function', 'Impacted / missing teeth', 'Surgery & team', 'Finishing & detailing', 'Retention',
    ]);
    const seen = new Set<string>();
    const targets = new Set<string>();
    for (const g of ORTHO_GROUPS) {
      expect(g.en.trim() && g.ar.trim(), g.id).toBeTruthy();
      expect(PLAN_ROWS).toContain(g.row);
      expect(g.items.length, g.id).toBeLessThanOrEqual(16);
      for (const i of g.items) {
        expect(seen.has(i.id), `duplicate id ${i.id}`).toBe(false);
        seen.add(i.id);
        expect(i.en.trim() && /[؀-ۿ]/.test(i.ar), i.id).toBeTruthy();
        const t = orthoItem(i.id)!;
        expect(PLAN_ROWS, i.id).toContain(t.row);
        expect(targets.has(`${t.row}|${t.value}`), `same plan line twice: ${t.row}|${t.value}`).toBe(false);
        targets.add(`${t.row}|${t.value}`);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(110);
  });

  it('the groups are roots of the plan tree with their items as kinds: valid ids, marks that draw, the group order of the owner, every one a whole-mouth option', () => {
    expect(MOUTH_ROOT_IDS).toHaveLength(14);
    expect(MOUTH_ROOT_IDS.filter((id) => id !== 'mAligner')).toHaveLength(13);
    for (const id of walkOrder([...MOUTH_ROOTS])) {
      expect(TOOTH_OPTION_ID_RE.test(id), id).toBe(true);
      const n = MOUTH_ROOTS.flatMap((r) => [r, ...(r.children ?? [])]).find((x) => x.id === id)!;
      expect(n.label.en.trim() && n.label.ar.trim(), id).toBeTruthy();
      expect(cleanMark(n.mark, 'plan'), id).toBeDefined();
      expect(optionScope([...MOUTH_ROOTS], id), id).toBe('mouth');
    }
    expect(MOUTH_ROOTS.find((n) => n.id === 'mAppliance')!.children!.map((k) => k.label.en).slice(0, 3)).toEqual(['Conventional brackets (MBT)', 'Roth', 'Self-ligating']);
  });

  it('every item keeps its plan-row target; the old presets keep their spelling and none of them is lost', () => {
    const c = ortho();
    expect(c.pickOf('mExtraction.fours')).toEqual({ row: 'Extractions', value: 'UR4 / UL4 / LR4 / LL4' });
    expect(c.pickOf('mAppliance.mbt')).toEqual({ row: 'Appliance', value: 'MBT' });
    expect(c.pickOf('mSurgery.orthognathic')).toEqual({ row: 'Additional dental TTT', value: 'Orthognathic referral' });
    expect(c.pickOf('mRetention.hawley')).toEqual({ row: 'Retention', value: 'Hawley retainer' });
    const have = new Set(ORTHO_GROUPS.flatMap((g) => g.items.map((i) => orthoItem(i.id)!)).map((t) => `${t.row}|${t.value}`));
    const aside = ['None', 'Upper Hawley + lower bonded', 'Crown / veneer', 'Whitening', 'Miniscrew', 'Surgical exposure', 'TPA'];
    for (const r of plan('ortho')) for (const p of r.presets) if (!aside.includes(p)) expect(have.has(`${r.label}|${p}`), `${r.label}|${p}`).toBe(true);
  });

  it('every starter rule names catalogue items that exist', () => {
    for (const list of Object.values(STARTER_TREATMENTS)) for (const r of list) for (const id of [...r.growing, ...r.adult]) expect(orthoItem(id), id).toBeDefined();
  });

  it("a plan row is spelled the way the case's template spells it", () => {
    const c = buildMouthPicks({ plan: [{ label: 'appliance', presets: [] }], own: [], extra: [] });
    expect(c.pickOf('mAppliance.mbt')).toEqual({ row: 'appliance', value: 'MBT' });
  });

  it('his own treatments (mine.whole) are roots of the plan tree in "My own"; a retired one stays hidden; what no item stands for is nameable', () => {
    const own = [
      { id: 'u_aaaa1111', label: { en: 'Habit breaker', ar: 'Habit breaker' }, mark: { badge: 'HB' }, row: 'appliance' },
      { id: 'u_bbbb2222', label: { en: 'Old one', ar: 'Old one' }, retired: true as const },
    ];
    const c = buildMouthPicks({ plan: plan('ortho'), own, extra: [{ row: 'Anchorage', value: 'Typed by hand' }] });
    expect(c.pickOf('u_aaaa1111')).toEqual({ row: 'Appliance', value: 'Habit breaker' });
    expect(c.idOf({ row: 'Appliance', value: 'Habit breaker' })).toBe('u_aaaa1111');
    const orphan = c.idOf({ row: 'Anchorage', value: 'Typed by hand' });
    expect(orphan).toMatch(/^mz/);
    expect(c.labels[orphan]).toMatchObject({ en: 'Typed by hand' });
    expect(c.rows).toEqual(plan('ortho').map((r) => r.label));
    const roots = wholeRootsOf(own);
    expect(roots.map((r) => [r.id, r.scope, !!r.retired])).toEqual([['u_aaaa1111', 'mouth', false], ['u_bbbb2222', 'mouth', true]]);
  });
});

describe('ONE catalogue for the tooth pop-up and the problem pop-up', () => {
  it('the app tree holds the tooth treatments AND the whole-mouth groups; the Orthodontics tile lists the tooth moves first, then every group', () => {
    const ids = APP_BASE_TREE.plan.map((n) => n.id);
    expect(ids.slice(-1)).toEqual(['other']);
    for (const id of MOUTH_ROOT_IDS) expect(ids).toContain(id);
    for (const id of ['crown', 'scaling', 'orthoMove', 'implant']) expect(ids).toContain(id);
    const tile = groupItems('plan', 'ortho', ids, () => true).map((i) => (i.kind === 'root' ? i.id : '@bridge'));
    expect(tile).toEqual(['orthoMove', ...MOUTH_ROOT_IDS]);
    // the clear-aligner specialty puts its mechanics, the appliance system and space gaining first; any other specialty lists the aligner mechanics last
    expect(orderForSpecialty(tile.map((id) => ({ id })), 'aligner').map((x) => x.id).slice(0, 3)).toEqual(['mAligner', 'mAppliance', 'mSpace']);
    expect(orderForSpecialty(tile.map((id) => ({ id })), 'ortho').map((x) => x.id).slice(-1)).toEqual(['mAligner']);
  });

  it('scope: tooth by default, mouth for the whole-mouth groups, both where a full mouth makes sense (scaling, whitening, sealants ...)', () => {
    expect(optionScope(APP_BASE_TREE.plan, 'crown.zirconia')).toBe('tooth');
    expect(optionScope(APP_BASE_TREE.plan, 'extraction')).toBe('tooth');
    expect(optionScope(APP_BASE_TREE.plan, 'mExpansion.rme')).toBe('mouth');
    for (const id of BOTH_ROOT_IDS) expect(optionScope(APP_BASE_TREE.plan, id), id).toBe('both');
    expect(BOTH_ROOT_IDS).toEqual(expect.arrayContaining(['scaling', 'whitening', 'sealant']));
  });

  it('the published tree and an older app are untouched: the built-in tree has no whole-mouth group and no scope, and the app tree is built on top by code', () => {
    expect(BUILTIN_TREE.plan.some((n) => MOUTH_ROOT_IDS.includes(n.id))).toBe(false);
    expect(JSON.stringify(BUILTIN_TREE)).not.toContain('"scope"');
    expect(toothOptionTreeSchema.safeParse(BUILTIN_TREE).success).toBe(true);
    expect(withMouthItems(APP_BASE_TREE)).toBe(APP_BASE_TREE);
    expect(withoutMouthItems(APP_BASE_TREE).plan.map((n) => n.id)).toEqual(BUILTIN_TREE.plan.map((n) => n.id));
  });

  it('a tree the owner published BEFORE this still reads (strict check) and still gets the whole-mouth groups, before "Other", in the app', () => {
    const doc = { toothOptions: JSON.parse(JSON.stringify(BUILTIN_TREE)) } as unknown as ContentDoc;
    expect(toothOptionTreeSchema.safeParse(doc.toothOptions).success).toBe(true);
    const std = standardToothTree(doc, APP_BASE_TREE);
    const ids = std.plan.map((n) => n.id);
    for (const id of MOUTH_ROOT_IDS) expect(ids.indexOf(id), id).toBeGreaterThan(-1);
    expect(ids.indexOf('mRetention')).toBeLessThan(ids.indexOf('other'));
    expect(optionScope(std.plan, 'mAppliance.mbt')).toBe('mouth');
    expect(optionScope(std.plan, 'scaling')).toBe('both');
  });

  it('his own whole-mouth treatments are roots of the effective tree, so BOTH pop-ups list them in "My own"', () => {
    const mine = { v: 1, findings: [], plan: [], whole: [{ id: 'u_aaaa1111', label: { en: 'Habit breaker', ar: 'Habit breaker' }, row: 'Appliance' }], hidden: [], firstBySpecialty: {}, updatedAt: 5 } as unknown as Parameters<typeof effectiveTreeOf>[1];
    const tree = effectiveTreeOf(null, mine);
    expect(tree.plan.find((n) => n.id === 'u_aaaa1111')).toMatchObject({ scope: 'mouth' });
    expect(tree.plan.some((n) => n.id === 'mAppliance')).toBe(true);
  });
});
