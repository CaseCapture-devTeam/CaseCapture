import { describe, expect, it } from 'vitest';
import { BUILTIN_ROOT_IDS, MARK_COLORS, TOOTH_OPTION_ID_RE, TOOTH_OPTION_LIMITS, flattenTree, pathLabel, plainOptionLabel, toothOptionTreeSchema, walkOrder, type ToothMark } from '@casecapture/shared';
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

/** The 13 findings and 21 planned items of the first release, in their first order. They keep their ids, names, colours and marks for ever. */
const ORIGINAL_FINDINGS = ['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured', 'other'];
const ORIGINAL_PLAN = ['extraction', 'restoration', 'rct', 'retreatment', 'postCore', 'crown', 'onlay', 'veneer', 'bridgeAbutment', 'bridgePontic', 'implant', 'scaling', 'perioSurgery', 'orthoMove', 'whitening', 'sealant', 'pulpotomy', 'ssc', 'spaceMaintainer', 'observe', 'other'];

/** The roots added later: id → [English, Arabic, short English, short Arabic, mark]. */
const NEW_FINDINGS: Record<string, [string, string, string, string, ToothMark]> = {
  pulp: ['Pulp / periapical disease', 'مرض اللب أو ما حول الذروة', 'Pulp', 'لب', { shape: 'triangle', color: 'red' }],
  periodontal: ['Pocket / bone loss', 'جيب لثوي أو فقد عظمي', 'Pocket', 'جيب لثوي', { shape: 'hatch', color: 'sky' }],
  recession: ['Gum recession', 'انحسار اللثة', 'Recession', 'انحسار', { shape: 'bar', color: 'coral' }],
  wear: ['Tooth wear', 'تآكل السن', 'Wear', 'تآكل', { shape: 'diamond', color: 'amber' }],
  discoloured: ['Discoloured', 'متغيّر اللون', 'Discoloured', 'تلوّن', { shape: 'star', color: 'slate' }],
  enamelDefect: ['Enamel defect', 'عيب في المينا', 'Enamel defect', 'عيب مينا', { badge: 'ED', color: 'violet' }],
  malposition: ['Malposition', 'سوء وضع السن', 'Malposition', 'سوء وضع', { badge: 'MP', color: 'green' }],
  developmental: ['Developmental anomaly', 'شذوذ نمائي', 'Developmental', 'نمائي', { badge: 'DV', color: 'steel' }],
  trauma: ['Trauma', 'رضّ (إصابة)', 'Trauma', 'رضّ', { badge: 'TR', color: 'ink' }],
  appliance: ['Appliance on tooth', 'جهاز على السن', 'Appliance', 'جهاز', { badge: 'AP', color: 'slate' }],
  sensitive: ['Sensitivity', 'حساسية', 'Sensitivity', 'حساسية', { badge: 'S', color: 'sky' }],
};
const NEW_PLAN: Record<string, [string, string, string, string, ToothMark]> = {
  rootResection: ['Hemisection / root amputation', 'شطر السن أو بتر جذر', 'Root resection', 'بتر جذر', { badge: 'HS' }],
  splint: ['Splint / fixed retainer', 'جبيرة أو مثبّت ثابت', 'Splint', 'جبيرة', { shape: 'bar' }],
  occlusalAdjust: ['Occlusal adjustment', 'تعديل الإطباق', 'Occlusal adjustment', 'تعديل الإطباق', { badge: 'OA' }],
  denture: ['Removable denture tooth', 'سن في طقم متحرك', 'Denture', 'طقم متحرك', { badge: 'RD' }],
  exposure: ['Surgical exposure', 'كشف جراحي', 'Exposure', 'كشف جراحي', { shape: 'triangle' }],
  lesionSurgery: ['Cyst / lesion surgery', 'جراحة كيس أو آفة', 'Lesion surgery', 'جراحة آفة', { shape: 'hatch' }],
  replant: ['Replantation / transplantation', 'إعادة زرع أو نقل سن', 'Replant / transplant', 'زرع أو نقل سن', { badge: 'RP' }],
  fluoride: ['Fluoride / preventive', 'فلورايد أو وقاية', 'Preventive', 'وقاية', { badge: 'F' }],
  recontour: ['Recontouring', 'إعادة تشكيل السن', 'Recontouring', 'إعادة تشكيل', { shape: 'diamond' }],
};
const without = (ids: string[]) => ids.filter((i) => i !== 'other');

describe('the built-in tree', () => {
  it('keeps the first 13 findings and 21 planned items in their first order, adds the new roots after them and keeps "other" last', () => {
    const f = BUILTIN_TREE.findings.map((n) => n.id);
    const p = BUILTIN_TREE.plan.map((n) => n.id);
    expect(f).toEqual([...without(ORIGINAL_FINDINGS), ...Object.keys(NEW_FINDINGS), 'other']);
    expect(p).toEqual([...without(ORIGINAL_PLAN), ...Object.keys(NEW_PLAN), 'other']);
    expect(f).toHaveLength(24);
    expect(p).toHaveLength(30);
    // the original ones keep their relative order, and the lists the rest of the app reads say the same
    expect(f.filter((i) => ORIGINAL_FINDINGS.includes(i))).toEqual(ORIGINAL_FINDINGS);
    expect(p.filter((i) => ORIGINAL_PLAN.includes(i))).toEqual(ORIGINAL_PLAN);
    expect([...TOOTH_STATUS_IDS]).toEqual(f);
    expect([...PLAN_ITEM_IDS]).toEqual(p);
  });

  it('still demands only the ORIGINAL built-in roots of a tree (so a document published before the new roots existed stays valid)', () => {
    expect([...BUILTIN_ROOT_IDS.findings]).toEqual(ORIGINAL_FINDINGS);
    expect([...BUILTIN_ROOT_IDS.plan]).toEqual(ORIGINAL_PLAN);
  });

  it('keeps the names of every original root exactly as they were, and names the new ones as agreed', () => {
    const names = (n: { label: { en: string; ar: string }; short?: { en: string; ar: string } }) => [n.label.en, n.label.ar, n.short?.en, n.short?.ar];
    const fin = { ...FINDING_NAMES, ...Object.fromEntries(Object.entries(NEW_FINDINGS).map(([k, v]) => [k, v.slice(0, 4)])) };
    const pl = { ...PLAN_NAMES, ...Object.fromEntries(Object.entries(NEW_PLAN).map(([k, v]) => [k, v.slice(0, 4)])) };
    for (const n of BUILTIN_TREE.findings) expect(names(n), n.id).toEqual(fin[n.id]);
    for (const n of BUILTIN_TREE.plan) expect(names(n), n.id).toEqual(pl[n.id]);
    // and the lists the rest of the app reads say the same
    for (const d of TOOTH_STATUSES) expect(names(d), d.id).toEqual(fin[d.id]);
    for (const d of PLAN_ITEMS) expect(names(d), d.id).toEqual(pl[d.id]);
  });

  it('keeps the colour of every finding: the literal print colour, the token and the palette name agree', () => {
    for (const d of TOOTH_STATUSES) {
      const c = MARK_COLORS.find((x) => x.id === d.color)!;
      expect([c.print, c.token], d.id).toEqual([d.print, d.token]);
      const mark = BUILTIN_TREE.findings.find((n) => n.id === d.id)!.mark;
      // the original roots draw the shape named like them; a new root draws the generic mark agreed for it, in its colour
      expect(mark, d.id).toEqual(NEW_FINDINGS[d.id] ? NEW_FINDINGS[d.id][4] : { shape: d.id, color: d.color });
      if (NEW_FINDINGS[d.id]) expect((mark as { color?: string }).color, d.id).toBe(d.color);
    }
    for (const n of BUILTIN_TREE.plan) expect(n.mark, n.id).toEqual(NEW_PLAN[n.id] ? NEW_PLAN[n.id][4] : { shape: n.id });
  });

  it('gives every root a different picture (so colour is never the only cue)', () => {
    for (const side of ['findings', 'plan'] as const) {
      const keys = BUILTIN_TREE[side].map((n) => JSON.stringify({ ...n.mark, color: side === 'findings' ? (n.mark as { color?: string }).color : undefined }));
      expect(new Set(keys).size, side).toBe(keys.length);
    }
  });

  it('holds only well-formed ids, within the shared limits (80 roots, 16 per node, 400 per tree)', () => {
    for (const side of ['findings', 'plan'] as const) {
      expect(BUILTIN_TREE[side].length).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.roots);
      const all = flattenTree(BUILTIN_TREE[side]);
      expect(new Set(all.map((f) => f.id)).size, side).toBe(all.length);
      for (const f of all) {
        expect(TOOTH_OPTION_ID_RE.test(f.id), f.id).toBe(true);
        expect(f.node.children?.length ?? 0, f.id).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.children);
      }
    }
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
      // added later
      'caries.arrested', 'caries.surface.cervical', 'restoration.lost', 'rct.missedCanal', 'crown.emax', 'abutment.conventional', 'pontic.defective', 'implant.mucositis',
      'impacted.pericoronitis', 'fractured.verticalRoot', 'missing.spaceClosed', 'pulp.necrosis', 'periodontal.furcation.grade3', 'recession.class2', 'wear.erosion',
      'discoloured.fluorosis', 'enamelDefect.mih', 'malposition.rotated', 'developmental.supernumerary', 'trauma.avulsion', 'appliance.clasp',
      'extraction.coronectomy', 'restoration.repair', 'rct.regenerative', 'retreatment.perforationRepair', 'crown.endocrown', 'onlay.overlay', 'bridgePontic.cantilever',
      'implant.softTissue', 'scaling.maintenance', 'perioSurgery.frenectomy', 'orthoMove.attachment', 'sealant.prr', 'spaceMaintainer.removable',
      'rootResection.bicuspidisation', 'splint.retainer', 'occlusalAdjust.highSpot', 'denture.overdenture', 'exposure.bonding', 'lesionSurgery.drainage', 'replant.autotransplant', 'fluoride.sdf', 'recontour.microabrasion',
    ]) expect(ids.has(id), id).toBe(true);
  });

  it('shows each specialty’s own plan items and findings first, and the rest behind "More"', () => {
    expect(PLAN_ITEMS_BY_SPECIALTY).toBe(FIRST_PLAN_BY_SPECIALTY);
    // the first items of a specialty only GREW: the old ones come first, in their old order
    expect(BUILTIN_TREE.firstBySpecialty.endo.plan).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction', 'rootResection']);
    expect(BUILTIN_TREE.firstBySpecialty.ortho.plan).toEqual(['extraction', 'orthoMove', 'restoration', 'observe', 'exposure', 'splint']);
    expect(BUILTIN_TREE.firstBySpecialty.surgery.plan).toEqual(['extraction', 'lesionSurgery', 'exposure', 'implant', 'replant', 'observe', 'restoration']);
    expect(BUILTIN_TREE.firstBySpecialty.tmd.plan).toEqual(['occlusalAdjust', 'crown', 'onlay', 'restoration', 'observe']);
    expect(BUILTIN_TREE.firstBySpecialty.endo.findings).toEqual(['pulp', 'caries', 'restoration', 'rct', 'crown', 'fractured', 'trauma', 'missing']);
    expect(BUILTIN_TREE.firstBySpecialty.tmd.findings).toEqual(['wear', 'fractured', 'mobile', 'missing', 'malposition', 'restoration', 'crown']);
    expect(Object.keys(BUILTIN_TREE.firstBySpecialty).sort()).toEqual(Object.keys(FIRST_PLAN_BY_SPECIALTY).sort());
    for (const sp of Object.keys(FIRST_PLAN_BY_SPECIALTY)) {
      expect(BUILTIN_TREE.firstBySpecialty[sp].findings?.length, sp).toBeGreaterThan(0);
      expect(BUILTIN_TREE.firstBySpecialty[sp].plan?.length, sp).toBeGreaterThan(0);
    }
    // the picker lists: first the specialty's own, then the rest in the tree's order, "other" last; nothing is lost
    expect(planItemsFor('endo').main).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction', 'rootResection']);
    expect(planItemsFor('endo').more.at(-1)).toBe('other');
    expect(planItemsFor('some-new-specialty').main).toEqual(['extraction', 'restoration', 'crown', 'rct', 'implant', 'observe']);
    for (const sp of [...Object.keys(FIRST_PLAN_BY_SPECIALTY), 'some-new-specialty']) {
      const p = planItemsFor(sp);
      expect([...p.main, ...p.more].sort(), sp).toEqual([...PLAN_ITEM_IDS].sort());
      expect(p.more.at(-1)).toBe('other');
      const f = findingsFor(sp);
      expect([...f.main, ...f.more].sort(), sp).toEqual([...TOOTH_STATUS_IDS].sort());
      expect(f.more.at(-1)).toBe('other');
      expect(f.main.length, sp).toBeGreaterThan(0);
    }
    expect(findingsFor('endo').main).toEqual(['pulp', 'caries', 'restoration', 'rct', 'crown', 'fractured', 'trauma', 'missing']);
    expect(findingsFor('endo').more.slice(0, 3)).toEqual(['abutment', 'pontic', 'implant']);
    // a specialty without an entry (a dentist's own template) starts with the original twelve findings, the new ones sit behind "More"
    expect(findingsFor('some-new-specialty').main).toEqual(ORIGINAL_FINDINGS.filter((i) => i !== 'other'));
    expect(findingsFor('some-new-specialty').more).toEqual([...Object.keys(NEW_FINDINGS), 'other']);
  });

  it('knows the same specialties the app ships', () => {
    // every built-in specialty with a plan table is a real specialty id
    const known = new Set<string>(DEFAULT_SPECIALTY_ORDER);
    for (const sp of Object.keys(BUILTIN_TREE.firstBySpecialty)) expect(known.has(sp), sp).toBe(true);
  });
});

describe('the plain names of the findings', () => {
  const nodes = BUILTIN_TREE.findings;
  const en = (id: string) => plainOptionLabel(nodes, undefined, id, 'en');
  const ar = (id: string) => plainOptionLabel(nodes, undefined, id, 'ar');

  it('says calculus and the discolourations the way a dentist does, in both languages', () => {
    expect(en('periodontal.calculus')).toBe('Calculus');
    expect(ar('periodontal.calculus')).toBe('جير');
    expect(pathLabel(nodes, undefined, 'periodontal.calculus', 'en')).toBe('Pocket · calculus'); // the path itself did not change
    expect(['stain', 'fluorosis', 'tetracycline', 'nonVital', 'whiteSpot'].map((k) => en(`discoloured.${k}`))).toEqual(['Stains', 'Fluorosis', 'Tetracycline stain', 'Dark tooth', 'White spot']);
    expect(ar('discoloured.stain')).toBe('تصبغات');
  });

  it('gives every plain name to an option that exists, in both languages, within the length of a name', () => {
    const ids = new Set(flattenTree(nodes).map((f) => f.id));
    const withPlain = flattenTree(nodes).filter((f) => f.node.plain);
    expect(withPlain.length).toBeGreaterThan(50);
    for (const f of withPlain) {
      expect(ids.has(f.id)).toBe(true);
      expect(f.node.plain!.en.trim().length).toBeGreaterThan(0);
      expect(f.node.plain!.ar.trim().length).toBeGreaterThan(0);
      expect(f.node.plain!.en.length).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.label);
      expect(f.node.plain!.ar.length).toBeLessThanOrEqual(TOOTH_OPTION_LIMITS.label);
    }
  });

  it('never leads with a root word that the leaf repeats ("Root caries", not "Caries · root caries"), and keeps the path where it reads well', () => {
    expect(en('caries.root')).toBe('Root caries');
    expect(en('caries.deep')).toBe('Caries · deep');
    expect(en('periodontal.pocket45')).toBe('Pocket 4–5 mm');
    expect(en('rct.missedCanal')).toBe('Missed canal');
    expect(en('mobile.grade2')).toBe('Mobile · grade 2');
  });

  it('is still a valid tree for the schema and leaves the plan side as it was', () => {
    expect(toothOptionTreeSchema.safeParse(BUILTIN_TREE).success).toBe(true);
    expect(flattenTree(BUILTIN_TREE.plan).some((f) => f.node.plain)).toBe(false);
  });
});
