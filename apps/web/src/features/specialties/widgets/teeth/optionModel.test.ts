import { describe, expect, it } from 'vitest';
import { mergeTrees, type ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { applyStatus, clearTooth, labelOf, parseToothChart, pathOf, summarize, summaryLine, teethText, type ToothChartData } from './model';
import { FINDING_TO_PLAN, applyPlanItem, clearPlanTooth, parseToothPlan, planIdForFinding, planItemsFor, planLabelOf, planSummaryLine, summarizePlan, teethWithFinding, type ToothPlanData } from './planModel';
import { planChipText, planSuggestions } from './planSuggest';
import { toothStory } from './story';

const empty = (): ToothChartData => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} });
const emptyPlan = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });

/** A tree with one option of the dentist's own at each level, as the next branches will produce it. */
const own: ToothOptionTree = mergeTrees(BUILTIN_TREE, {
  findings: [
    { id: 'u_abcd1234', label: { en: 'Erosion', ar: 'تآكل' }, short: { en: 'Erosion', ar: 'تآكل' }, mark: { badge: 'ER', color: 'violet' } },
    { id: 'caries', children: [{ id: 'caries.u_zz990011', label: { en: 'Arrested', ar: 'متوقف' }, short: { en: 'arrested', ar: 'متوقف' }, mark: { shape: 'ring', color: 'green' } }] },
  ],
  plan: [
    { id: 'u_plan0001', label: { en: 'Splint', ar: 'جبيرة' }, mark: { shape: 'star' } },
    { id: 'extraction', children: [{ id: 'extraction.u_mini0001', label: { en: 'Mini', ar: 'صغير' }, short: { en: 'mini', ar: 'صغير' } }] },
  ],
});

describe('an old chart (root ids only)', () => {
  const raw = { system: 'Palmer', dentition: 'permanent', teeth: { 16: { status: ['crown', 'caries'] }, 26: { status: ['other'], note: 'check' }, 36: { status: 'missing' } } };
  it('reads exactly as it always did: same ids, same order, no extra keys', () => {
    expect(parseToothChart(raw)).toEqual({ formatVersion: 1, system: 'Palmer', dentition: 'permanent', teeth: { '16': { status: ['caries', 'crown'] }, '26': { status: ['other'], note: 'check' }, '36': { status: ['missing'] } } });
    expect(parseToothChart(raw, own)).toEqual(parseToothChart(raw));
  });
  it('summarises with the old names and no path', () => {
    const d = parseToothChart(raw);
    expect(summarize(d).map((s) => [s.status, s.short.en, s.label.en, s.teeth])).toEqual([
      ['missing', 'Missing', 'Missing', ['36']],
      ['caries', 'Caries', 'Caries', ['16']],
      ['crown', 'Crown', 'Crown', ['16']],
      ['other', 'Other', 'Other (note)', ['26']],
    ]);
    expect(summaryLine(d, 'en')).toBe('Missing: LL6 · Caries: UR6 · Crown: UR6 · Other: UL6 (check)');
  });
  it('an old plan reads the same too', () => {
    const raw2 = { teeth: { 18: { plan: ['extraction'] }, 16: { plan: ['crown', 'rct'] } }, _applied: { extraction: 'Extraction: 18' } };
    const p = parseToothPlan(raw2);
    expect(p).toEqual({ formatVersion: 1, teeth: { '16': { plan: ['rct', 'crown'] }, '18': { plan: ['extraction'] } }, _applied: { extraction: 'Extraction: 18' } });
    expect(planSummaryLine(p, 'en', 'FDI')).toBe('Extraction: 18 · Root canal: 16 · Crown: 16');
  });
});

describe('branches', () => {
  it('stores the leaf id and names it with its path in both languages', () => {
    const d = applyStatus(empty(), ['16', '17'], 'caries.deep', true);
    expect(d.teeth['16'].status).toEqual(['caries.deep']);
    expect(pathOf(BUILTIN_TREE, undefined, 'caries.deep')).toEqual({ en: 'Caries · deep', ar: 'تسوس · عميق' });
    expect(pathOf(BUILTIN_TREE, undefined, 'caries.surface.mesial').en).toBe('Caries · by surface · mesial');
    const s = summarize(d);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ status: 'caries.deep', root: 'caries', teeth: ['17', '16'] });
    expect(s[0].short.en).toBe('Caries · deep');
    expect(s[0].label.en).toBe('Caries · deep'); // a branch is named by its path in the legend
    expect(summaryLine(d, 'en')).toBe('Caries · deep: 17, 16');
    expect(summaryLine(d, 'ar')).toBe('تسوس · عميق: 17, 16');
    expect(teethText(d, s[0])).toBe('17, 16');
  });

  it('never holds an option together with its own ancestor or descendant: choosing a child replaces the bare root, and the other way round', () => {
    let d = applyStatus(empty(), ['16'], 'caries', true);
    d = applyStatus(d, ['16'], 'caries.deep', true);
    expect(d.teeth['16'].status).toEqual(['caries.deep']);
    d = applyStatus(d, ['16'], 'caries', true);
    expect(d.teeth['16'].status).toEqual(['caries']);
    d = applyStatus(d, ['16'], 'caries.surface.mesial', true);
    expect(d.teeth['16'].status).toEqual(['caries.surface.mesial']);
    // a level up replaces what is below it, a level down replaces what is above it
    d = applyStatus(d, ['16'], 'caries.surface', true);
    expect(d.teeth['16'].status).toEqual(['caries.surface']);
    d = applyStatus(d, ['16'], 'caries.surface.distal', true);
    expect(d.teeth['16'].status).toEqual(['caries.surface.distal']);
    // different roots live together, in tree order
    d = applyStatus(d, ['16'], 'crown.zirconia', true);
    expect(d.teeth['16'].status).toEqual(['caries.surface.distal', 'crown.zirconia']);
    // clearing removes only what is asked
    expect(applyStatus(d, ['16'], 'caries.surface.distal', false).teeth['16'].status).toEqual(['crown.zirconia']);
    expect(applyStatus(d, ['16'], 'caries', false)).toBe(d); // the root is not held: nothing changes
  });

  it('lets siblings coexist on one tooth: mesial AND distal caries, composite AND class II', () => {
    let d = applyStatus(empty(), ['16'], 'caries.surface.mesial', true);
    d = applyStatus(d, ['16'], 'caries.surface.distal', true);
    d = applyStatus(d, ['16'], 'caries.deep', true);
    expect(d.teeth['16'].status).toEqual(['caries.deep', 'caries.surface.mesial', 'caries.surface.distal']);
    let p = applyPlanItem(emptyPlan(), ['16'], 'restoration.composite', true);
    p = applyPlanItem(p, ['16'], 'restoration.class.ii', true);
    p = applyPlanItem(p, ['16'], 'implant.boneGraft', true);
    p = applyPlanItem(p, ['16'], 'implant.sinusLift', true);
    expect(p.teeth['16'].plan).toEqual(['restoration.composite', 'restoration.class.ii', 'implant.boneGraft', 'implant.sinusLift']);
    // the root clears every kind below it, a kind clears the bare root
    p = applyPlanItem(p, ['16'], 'implant', true);
    expect(p.teeth['16'].plan).toEqual(['restoration.composite', 'restoration.class.ii', 'implant']);
    p = applyPlanItem(p, ['16'], 'restoration.class', true); // a level up takes its kinds off, not the sibling "composite"
    expect(p.teeth['16'].plan).toEqual(['restoration.composite', 'restoration.class', 'implant']);
    p = applyPlanItem(p, ['16'], 'restoration.class.v', true);
    expect(p.teeth['16'].plan).toEqual(['restoration.composite', 'restoration.class.v', 'implant']);
    // one of two siblings can be taken off alone
    expect(applyStatus(d, ['16'], 'caries.surface.mesial', false).teeth['16'].status).toEqual(['caries.deep', 'caries.surface.distal']);
  });

  it('applies a kind to several teeth at once: each tooth swaps only the options related to it and keeps its siblings', () => {
    let d = applyStatus(empty(), ['16'], 'extraction.simple', true);
    d = applyStatus(d, ['26'], 'extraction.retainedRoot', true);
    d = applyStatus(d, ['16', '26', '99'], 'extraction.surgical.cyst', true);
    expect(d.teeth['16'].status).toEqual(['extraction.simple', 'extraction.surgical.cyst']);
    expect(d.teeth['26'].status).toEqual(['extraction.surgical.cyst', 'extraction.retainedRoot']);
    expect(d.teeth['99']).toBeUndefined();
    d = applyStatus(d, ['16', '26'], 'extraction', true); // the root takes every kind off both
    expect(d.teeth['16'].status).toEqual(['extraction']);
    expect(d.teeth['26'].status).toEqual(['extraction']);
  });

  it('repairs a stored tooth that holds a root with its own branch (the deeper one stays)', () => {
    expect(parseToothChart({ teeth: { 16: { status: ['caries', 'caries.deep', 'crown'] } } }).teeth['16'].status).toEqual(['caries.deep', 'crown']);
    expect(parseToothPlan({ teeth: { 16: { plan: ['extraction.surgical', 'extraction.surgical.cyst'] } } }).teeth['16'].plan).toEqual(['extraction.surgical.cyst']);
  });

  it('ranks by the tree walk: a branch right after its root, roots in tree order', () => {
    const d = parseToothChart({ teeth: { 16: { status: ['fractured.root', 'caries.deep', 'missing.extracted', 'implant'] } } });
    expect(d.teeth['16'].status).toEqual(['missing.extracted', 'caries.deep', 'implant', 'fractured.root']);
    const s = summarize(parseToothChart({ teeth: { 16: { status: ['caries.deep'] }, 26: { status: ['caries'] }, 36: { status: ['caries.surface.distal'] } } }));
    expect(s.map((x) => x.status)).toEqual(['caries', 'caries.deep', 'caries.surface.distal']);
  });
});

describe('options the tree does not have (a dentist’s own, or one deleted)', () => {
  it('snapshots the label when the option is set, and keeps the picture’s mark with it', () => {
    const d = applyStatus(empty(), ['16'], 'u_abcd1234', true, own);
    expect(d.labels).toEqual({ u_abcd1234: { en: 'Erosion', ar: 'تآكل', mark: { badge: 'ER', color: 'violet' } } });
    const child = applyStatus(empty(), ['16'], 'caries.u_zz990011', true, own);
    expect(child.labels).toEqual({ 'caries.u_zz990011': { en: 'arrested', ar: 'متوقف', mark: { shape: 'ring', color: 'green' } } }); // the built-in root needs none
    expect(applyStatus(empty(), ['16'], 'caries.deep', true, own).labels).toBeUndefined();
  });

  it('reads an unknown id with its snapshot, on a device whose tree lacks the option', () => {
    const made = applyStatus(applyStatus(empty(), ['16'], 'u_abcd1234', true, own), ['26'], 'caries.u_zz990011', true, own);
    const elsewhere = parseToothChart(JSON.parse(JSON.stringify(made)), BUILTIN_TREE);
    expect(elsewhere.teeth['16'].status).toEqual(['u_abcd1234']);
    expect(elsewhere.teeth['26'].status).toEqual(['caries.u_zz990011']);
    expect(labelOf(BUILTIN_TREE, elsewhere.labels, 'u_abcd1234')).toEqual({ en: 'Erosion', ar: 'تآكل' });
    expect(pathOf(BUILTIN_TREE, elsewhere.labels, 'caries.u_zz990011')).toEqual({ en: 'Caries · arrested', ar: 'تسوس · متوقف' });
    expect(summaryLine(elsewhere, 'en')).toBe('Caries · arrested: 26 · Erosion: 16');
    // ranked: the own branch right after its built-in root, the own root after every built-in one
    expect(summarize(elsewhere).map((s) => s.status)).toEqual(['caries.u_zz990011', 'u_abcd1234']);
  });

  it('never leaves a name empty: no snapshot gives the root plus the raw word', () => {
    const d = parseToothChart({ teeth: { 16: { status: ['caries.u_gone0001', 'u_gone0002'] } } });
    expect(pathOf(BUILTIN_TREE, d.labels, 'caries.u_gone0001').en).toBe('Caries · u_gone0001');
    expect(labelOf(BUILTIN_TREE, d.labels, 'u_gone0002')).toEqual({ en: 'u_gone0002', ar: 'u_gone0002' });
    expect(labelOf(BUILTIN_TREE, d.labels, 'caries.u_gone0001').en).toBe('Caries · u_gone0001');
    expect(summaryLine(d, 'en')).toBe('Caries · u_gone0001: 16 · u_gone0002: 16');
  });

  it('prunes the snapshot to the options still in use', () => {
    let d = applyStatus(empty(), ['16'], 'u_abcd1234', true, own);
    d = applyStatus(d, ['26'], 'caries.u_zz990011', true, own);
    expect(Object.keys(d.labels!).sort()).toEqual(['caries.u_zz990011', 'u_abcd1234']);
    d = applyStatus(d, ['16'], 'u_abcd1234', false, own);
    expect(Object.keys(d.labels!)).toEqual(['caries.u_zz990011']);
    expect(clearTooth(d, '26').labels).toBeUndefined();
    // a stored snapshot of something no tooth holds, or something built in, is dropped on read
    const stale = parseToothChart({ teeth: { 16: { status: ['caries'] } }, labels: { u_old00001: { en: 'x', ar: 'x' }, caries: { en: 'Caries!', ar: 'x' } } });
    expect(stale.labels).toBeUndefined();
  });

  it('keeps a chart’s unknown keys, and a snapshot of a bad shape does no harm', () => {
    const d = parseToothChart({ extra: { keep: 1 }, teeth: { 16: { status: ['u_abcd1234'] } }, labels: { u_abcd1234: 'nope', 'bad id': { en: 'x', ar: 'x' } } });
    expect((d as unknown as Record<string, unknown>).extra).toEqual({ keep: 1 });
    expect(d.labels).toBeUndefined();
    expect(d.teeth['16'].status).toEqual(['u_abcd1234']);
  });

  it('an old app reading a new case loses nothing on save: `labels` is just another key it keeps', () => {
    const made = applyStatus(empty(), ['16'], 'u_abcd1234', true, own);
    expect(Object.keys(made)).toContain('labels');
    expect(parseToothChart(made).labels).toEqual(made.labels);
  });
});

describe('the plan chart', () => {
  it('stores leaf ids, one per branch, and reads them back with path labels', () => {
    let p = applyPlanItem(emptyPlan(), ['18', '28'], 'extraction.surgical.cyst', true);
    p = applyPlanItem(p, ['16'], 'crown', true);
    p = applyPlanItem(p, ['16'], 'crown.zirconia', true);
    expect(p.teeth['16'].plan).toEqual(['crown.zirconia']);
    expect(summarizePlan(p).map((s) => [s.item, s.root, s.short.en, s.teeth])).toEqual([
      ['extraction.surgical.cyst', 'extraction', 'Extraction · surgical · with cyst removal', ['18', '28']],
      ['crown.zirconia', 'crown', 'Crown · zirconia', ['16']],
    ]);
    expect(planSummaryLine(p, 'en', 'FDI')).toBe('Extraction · surgical · with cyst removal: 18, 28 · Crown · zirconia: 16');
    expect(planSummaryLine(p, 'ar', 'FDI')).toBe('خلع · جراحي · مع إزالة كيسة: 18, 28 · تاج · زركون: 16');
    expect(clearPlanTooth(p, '16').teeth['16']).toBeUndefined();
  });

  it('snapshots and prunes the labels of its own options', () => {
    let p = applyPlanItem(emptyPlan(), ['16'], 'u_plan0001', true, own);
    p = applyPlanItem(p, ['17'], 'extraction.u_mini0001', true, own);
    expect(p.labels).toEqual({ u_plan0001: { en: 'Splint', ar: 'جبيرة', mark: { shape: 'star' } }, 'extraction.u_mini0001': { en: 'mini', ar: 'صغير' } });
    const elsewhere = parseToothPlan(JSON.parse(JSON.stringify(p)));
    expect(planLabelOf(BUILTIN_TREE, elsewhere.labels, 'u_plan0001').en).toBe('Splint');
    expect(planSummaryLine(elsewhere, 'en', 'FDI')).toBe('Extraction · mini: 17 · Splint: 16');
    p = applyPlanItem(p, ['16'], 'u_plan0001', false, own);
    expect(Object.keys(p.labels!)).toEqual(['extraction.u_mini0001']);
  });

  it('lists the picker’s roots from the tree: retired ones stay listed (the picker hides them), own roots come after the built-in ones, "other" last', () => {
    const t = mergeTrees(own, { plan: [{ id: 'sealant', retired: true }], firstBySpecialty: { endo: { plan: ['u_plan0001', 'rct'] } } });
    const { main, more } = planItemsFor('endo', t);
    expect(main).toEqual(['u_plan0001', 'rct']);
    expect(more.at(-1)).toBe('other');
    expect(more).toContain('sealant');
    expect(more).toContain('u_plan0001'.replace('u_plan0001', 'extraction'));
    expect(planItemsFor('endo', own).more.at(-2)).toBe('u_plan0001');
  });

  it('copies a finding into the plan option of the same branch when the plan tree has one', () => {
    expect(FINDING_TO_PLAN.extraction).toBe('extraction');
    expect(planIdForFinding('extraction')).toBe('extraction');
    expect(planIdForFinding('extraction.surgical.cyst')).toBe('extraction.surgical.cyst');
    expect(planIdForFinding('extraction.retainedRoot')).toBe('extraction'); // no such branch in the plan: the root
    expect(planIdForFinding('caries')).toBeUndefined();
    const f = parseToothChart({ teeth: { 18: { status: ['extraction.simple'] }, 28: { status: ['caries', 'extraction'] }, 38: { status: ['caries'] } } });
    expect(teethWithFinding(f, 'extraction')).toEqual(['18', '28']);
  });
});

describe('plan chips', () => {
  const p = applyPlanItem(applyPlanItem(emptyPlan(), ['18', '28'], 'extraction.surgical', true), ['16'], 'crown', true);
  it('are named by the path of the option', () => {
    expect(planChipText(p, 'extraction.surgical', 'FDI', 'en')).toBe('Extraction · surgical: 18, 28');
    expect(planChipText(p, 'extraction.surgical', 'FDI', 'ar')).toBe('خلع · جراحي: 18, 28');
    expect(planChipText(p, 'extraction', 'FDI', 'en')).toBeUndefined(); // nobody holds the root itself
    expect(planChipText(p, 'crown', 'Universal', 'en')).toBe('Crown: 3');
  });
  it('point at the plan row of the ROOT item and remember the full option id', () => {
    const s = planSuggestions(p, 'FDI', 'en', 'ortho');
    expect(s.map((x) => x.text)).toEqual(['Extraction · surgical: 18, 28', 'Crown: 16']);
    expect(s[0].hint).toEqual(['Extractions']); // ortho's row for extraction, though the chip is for a branch
    expect(s[0].from).toEqual(['extraction.surgical']);
    expect(s[1].hint).toEqual(['Additional dental TTT']);
  });
});

describe('siblings on one tooth', () => {
  it('give one plan chip per stored id, and each chip is remembered under its own full id', () => {
    let p = applyPlanItem(emptyPlan(), ['18'], 'extraction.simple', true);
    p = applyPlanItem(p, ['18', '28'], 'extraction.rootTip', true);
    expect(p.teeth['18'].plan).toEqual(['extraction.simple', 'extraction.rootTip']);
    const s = planSuggestions(p, 'FDI', 'en', 'ortho');
    expect(s.map((x) => x.text)).toEqual(['Extraction · simple: 18', 'Extraction · root tip: 18, 28']);
    expect(s.map((x) => x.from)).toEqual([['extraction.simple'], ['extraction.rootTip']]);
    expect(s.every((x) => x.hint[0] === 'Extractions')).toBe(true);
  });
  it('are told by toothStory in tree order, and summarised once per id', () => {
    const widgets = { teeth: { formatVersion: 1, teeth: { 16: { status: ['caries.surface.distal', 'caries.surface.mesial'] } } } };
    const story = toothStory({ widgets });
    expect(story.teeth[0].findings.map((f) => f.path.en)).toEqual(['Caries · by surface · mesial', 'Caries · by surface · distal']);
    expect(summarize(parseToothChart(widgets.teeth)).map((s) => s.status)).toEqual(['caries.surface.mesial', 'caries.surface.distal']);
  });
});

describe('toothStory', () => {
  const widgets = {
    teeth: { formatVersion: 1, system: 'Palmer', dentition: 'permanent', teeth: { 16: { status: ['caries.deep'] }, 26: { status: ['other'], note: 'cracked cusp' } } },
    teethPlan: { formatVersion: 1, teeth: { 16: { plan: ['rct.multiVisit', 'crown'] }, 36: { plan: ['implant.immediate'] } } },
  };
  it('lists the teeth in chart order with findings and plan, path names in both languages, and the numbering system', () => {
    const story = toothStory({ widgets });
    expect(story.system).toBe('Palmer');
    expect(story.teeth.map((t) => t.fdi)).toEqual(['16', '26', '36']);
    expect(story.teeth[0].findings).toEqual([{ id: 'caries.deep', path: { en: 'Caries · deep', ar: 'تسوس · عميق' }, root: 'caries' }]);
    expect(story.teeth[0].plan.map((e) => e.path.en)).toEqual(['Root canal · multiple visits', 'Crown']);
    expect(story.teeth[1].findings[0]).toMatchObject({ id: 'other', note: 'cracked cusp' });
    expect(story.teeth[1].plan).toEqual([]);
    expect(story.teeth[2]).toMatchObject({ findings: [], plan: [{ id: 'implant.immediate', root: 'implant', path: { en: 'Implant · immediate placement' } }] });
  });
  it('gives nothing for a case without charts, and names a snapshot-only option', () => {
    expect(toothStory({ widgets: {} })).toEqual({ system: 'FDI', dentition: 'permanent', teeth: [] });
    const made = applyStatus(empty(), ['11'], 'u_abcd1234', true, own);
    expect(toothStory({ widgets: { teeth: made } }).teeth[0].findings[0].path).toEqual({ en: 'Erosion', ar: 'تآكل' });
  });
  it('reads the tree it is given', () => {
    const t = mergeTrees(BUILTIN_TREE, { findings: [{ id: 'caries', children: [{ id: 'caries.deep', label: { en: 'Deep!', ar: 'عميق!' }, short: { en: 'very deep', ar: 'عميق جداً' } }] }] });
    expect(toothStory({ widgets }, t).teeth[0].findings[0].path.en).toBe('Caries · very deep');
  });
});
