import { describe, expect, it } from 'vitest';
import { BUILTIN_ROOT_IDS, MARK_COLORS, TOOTH_OPTION_LIMITS, flattenTree, toothOptionTreeSchema, walkOrder } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { FIRST_PLAN_BY_SPECIALTY, PLAN_ITEMS, PLAN_ITEM_IDS, TOOTH_STATUSES, TOOTH_STATUS_IDS } from './builtinRoots';
import { findingsFor } from './model';
import { PLAN_ITEMS_BY_SPECIALTY, planItemsFor } from './planModel';
import { DEFAULT_SPECIALTY_ORDER } from '@casecapture/shared';

/** The names of the 13 findings and 21 planned items as they were before the branches existed (copied, so a change here is deliberate). */
const FINDING_NAMES: Record<string, [string, string, string, string]> = {
  missing: ['Missing', 'مفقود', 'Missing', 'مفقود'],
  caries: ['Caries', 'تسوس', 'Caries', 'تسوس'],
  restoration: ['Restoration / filling', 'حشوة / ترميم', 'Restoration', 'حشوة'],
  rct: ['Root canal treated', 'معالج لبياً (علاج جذور)', 'Root canal', 'علاج جذور'],
  crown: ['Crown', 'تاج', 'Crown', 'تاج'],
  abutment: ['Bridge abutment', 'دعامة جسر', 'Bridge abutment', 'دعامة جسر'],
  pontic: ['Bridge pontic', 'وسيط جسر', 'Bridge pontic', 'وسيط جسر'],
  implant: ['Implant', 'زرعة', 'Implant', 'زرعة'],
  impacted: ['Impacted', 'مطمور', 'Impacted', 'مطمور'],
  extraction: ['Extraction planned', 'خلع مخطط', 'Extraction', 'خلع'],
  mobile: ['Mobile', 'متحرك', 'Mobile', 'متحرك'],
  fractured: ['Fractured', 'مكسور', 'Fractured', 'مكسور'],
  other: ['Other (note)', 'أخرى (ملاحظة)', 'Other', 'أخرى'],
};
const PLAN_NAMES: Record<string, [string, string, string, string]> = {
  extraction: ['Extraction', 'خلع', 'Extraction', 'خلع'],
  restoration: ['Filling / restoration', 'حشوة / ترميم', 'Restoration', 'حشوة'],
  rct: ['Root canal treatment', 'علاج جذور', 'Root canal', 'علاج جذور'],
  retreatment: ['Root canal retreatment', 'إعادة علاج الجذور', 'Retreatment', 'إعادة علاج'],
  postCore: ['Post and core', 'وتد وبناء', 'Post & core', 'وتد وبناء'],
  crown: ['Crown', 'تاج', 'Crown', 'تاج'],
  onlay: ['Onlay / inlay', 'أونلاي / إنلاي', 'Onlay', 'أونلاي'],
  veneer: ['Veneer', 'قشرة (فينير)', 'Veneer', 'فينير'],
  bridgeAbutment: ['Bridge abutment', 'دعامة جسر', 'Bridge abutment', 'دعامة جسر'],
  bridgePontic: ['Bridge pontic', 'وسيط جسر', 'Bridge pontic', 'وسيط جسر'],
  implant: ['Implant', 'زرعة', 'Implant', 'زرعة'],
  scaling: ['Scaling and root planing', 'تنظيف وتسوية الجذور', 'Scaling', 'تنظيف'],
  perioSurgery: ['Gum surgery', 'جراحة لثة', 'Gum surgery', 'جراحة لثة'],
  orthoMove: ['Orthodontic movement', 'حركة تقويمية', 'Tooth movement', 'حركة تقويمية'],
  whitening: ['Whitening', 'تبييض', 'Whitening', 'تبييض'],
  sealant: ['Fissure sealant', 'سادّ شقوق', 'Sealant', 'سادّ شقوق'],
  pulpotomy: ['Pulpotomy', 'بتر لب', 'Pulpotomy', 'بتر لب'],
  ssc: ['Stainless-steel crown', 'تاج فولاذي', 'SS crown', 'تاج فولاذي'],
  spaceMaintainer: ['Space maintainer', 'حافظ مسافة', 'Space maintainer', 'حافظ مسافة'],
  observe: ['Observe / monitor', 'مراقبة / متابعة', 'Monitor', 'متابعة'],
  other: ['Other (note)', 'أخرى (ملاحظة)', 'Other', 'أخرى'],
};

describe('the built-in tree', () => {
  it('has exactly the 13 findings and 21 planned items at its roots, in today’s order', () => {
    expect(BUILTIN_TREE.findings.map((n) => n.id)).toEqual([...TOOTH_STATUS_IDS]);
    expect(BUILTIN_TREE.plan.map((n) => n.id)).toEqual([...PLAN_ITEM_IDS]);
    expect([...BUILTIN_ROOT_IDS.findings]).toEqual([...TOOTH_STATUS_IDS]);
    expect([...BUILTIN_ROOT_IDS.plan]).toEqual([...PLAN_ITEM_IDS]);
  });

  it('keeps the names of every root exactly as they were', () => {
    for (const n of BUILTIN_TREE.findings) expect([n.label.en, n.label.ar, n.short?.en, n.short?.ar], n.id).toEqual(FINDING_NAMES[n.id]);
    for (const n of BUILTIN_TREE.plan) expect([n.label.en, n.label.ar, n.short?.en, n.short?.ar], n.id).toEqual(PLAN_NAMES[n.id]);
    // and the lists the rest of the app reads say the same
    for (const d of TOOTH_STATUSES) expect([d.label.en, d.label.ar, d.short.en, d.short.ar]).toEqual(FINDING_NAMES[d.id]);
    for (const d of PLAN_ITEMS) expect([d.label.en, d.label.ar, d.short.en, d.short.ar]).toEqual(PLAN_NAMES[d.id]);
  });

  it('keeps the colour of every finding: the literal print colour, the token and the palette name agree', () => {
    for (const d of TOOTH_STATUSES) {
      const c = MARK_COLORS.find((x) => x.id === d.color)!;
      expect([c.print, c.token], d.id).toEqual([d.print, d.token]);
      expect(BUILTIN_TREE.findings.find((n) => n.id === d.id)!.mark).toEqual({ shape: d.id, color: d.color });
    }
    for (const n of BUILTIN_TREE.plan) expect(n.mark).toEqual({ shape: n.id });
  });

  it('passes the strict schema and its limits', () => {
    const r = toothOptionTreeSchema.safeParse(BUILTIN_TREE);
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))).toBe(true);
    for (const side of ['findings', 'plan'] as const) {
      expect(flattenTree(BUILTIN_TREE[side]).length).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.perTree);
    }
  });

  it('names every option in both languages, with short names that fit', () => {
    for (const side of ['findings', 'plan'] as const) {
      for (const { id, node, depth } of flattenTree(BUILTIN_TREE[side])) {
        expect(node.label.en.length && node.label.ar.length, id).toBeGreaterThan(0);
        expect(node.label.en.length, id).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.label);
        if (node.short) expect(node.short.en.length, id).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.short);
        expect(node.short?.ar.length, id).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.short);
        expect(depth).toBeLessThanOrEqual(3);
        // Arabic is Arabic (clinical abbreviations such as MTA or GIC may stay Latin)
        expect(/[؀-ۿ]/.test(node.label.ar) || /^[A-Z]{2,4}$/.test(node.label.ar), `${id}: ${node.label.ar}`).toBe(true);
        // a branch carries no mark of its own: it draws like its root
        if (depth > 1) expect(node.mark, id).toBeUndefined();
      }
    }
  });

  it('has the branches the owner asked for', () => {
    const ids = new Set([...walkOrder(BUILTIN_TREE.findings), ...walkOrder(BUILTIN_TREE.plan)]);
    for (const id of [
      'caries.deep', 'caries.surface.mesial', 'restoration.composite', 'rct.periapical', 'crown.zirconia', 'implant.periImplantitis', 'impacted.horizontal',
      'extraction.surgical.cyst', 'mobile.grade3', 'fractured.crown.pulp', 'missing.congenital',
      'extraction.surgical.sectioning', 'restoration.class.v', 'rct.apexification', 'retreatment.apicoectomy', 'postCore.fibre', 'crown.emax', 'veneer.noPrep',
      'bridgeAbutment.resinBonded', 'bridgePontic.implant', 'implant.sinusLift.crestal', 'implant.immediateLoading', 'scaling.rootPlaning', 'perioSurgery.crownLengthening',
      'orthoMove.tad', 'whitening.internal', 'pulpotomy.pulpectomy', 'ssc.hall', 'spaceMaintainer.distalShoe', 'observe.fluoride',
    ]) expect(ids.has(id), id).toBe(true);
  });

  it('shows the same plan items first per specialty as before, and a findings order for the same specialties', () => {
    expect(PLAN_ITEMS_BY_SPECIALTY).toBe(FIRST_PLAN_BY_SPECIALTY);
    expect(BUILTIN_TREE.firstBySpecialty.endo.plan).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction']);
    expect(BUILTIN_TREE.firstBySpecialty.ortho.plan).toEqual(['extraction', 'orthoMove', 'restoration', 'observe']);
    expect(Object.keys(BUILTIN_TREE.firstBySpecialty).sort()).toEqual(Object.keys(FIRST_PLAN_BY_SPECIALTY).sort());
    for (const sp of Object.keys(FIRST_PLAN_BY_SPECIALTY)) expect(BUILTIN_TREE.firstBySpecialty[sp].findings?.length, sp).toBeGreaterThan(0);
    // the picker lists: first the specialty's own, then the rest in the tree's order, "other" last
    expect(planItemsFor('endo').main).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction']);
    expect(planItemsFor('endo').more.at(-1)).toBe('other');
    expect(planItemsFor('some-new-specialty').main).toEqual(['extraction', 'restoration', 'crown', 'rct', 'implant', 'observe']);
    expect([...findingsFor('endo').main, ...findingsFor('endo').more]).toEqual([...TOOTH_STATUS_IDS]); // endodontics keeps the fixed order
    const ortho = [...findingsFor('ortho').main, ...findingsFor('ortho').more];
    expect(ortho).toHaveLength(13);
    expect(ortho[0]).toBe('missing');
    expect(ortho.at(-1)).toBe('other');
  });

  it('knows the same specialties the app ships', () => {
    // every built-in specialty with a plan table is a real specialty id
    const known = new Set<string>(DEFAULT_SPECIALTY_ORDER);
    for (const sp of Object.keys(BUILTIN_TREE.firstBySpecialty)) expect(known.has(sp), sp).toBe(true);
  });
});
