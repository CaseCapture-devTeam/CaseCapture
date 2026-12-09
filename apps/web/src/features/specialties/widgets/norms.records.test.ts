import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, suggestions, type Field, type FieldStatus, type GroupReading } from './schema';
import { CANALS_SCHEMA, IMPLANT_SCHEMA } from './schemas';
import { CANAL_FIELDS, TOOTH_FIELDS, canalPresets, canalQuickAdd, canalReview } from './tools/canals.tool';
import { IMPLANT_SITE_FIELDS, implantReview } from './tools/implantSite.tool';
import { placementOf } from './suggest';
import { canalPages, implantPages } from './repeatPages';
import { CLINICAL_NORMS } from './norms';

const site = (values: Record<string, unknown>): GroupReading => interpret(IMPLANT_SCHEMA, { sites: [{ id: 'a', ...values }] }).groups.sites[0];
const tooth = (values: Record<string, unknown>): GroupReading => interpret(CANALS_SCHEMA, { teeth: [{ id: 't', ...values }] }).groups.teeth[0];
const canal = (values: Record<string, unknown>): GroupReading => tooth({ tooth: ['16'], canals: [{ id: 'c', ...values }] }).groups.canals[0];

type Row = [number, string | undefined, FieldStatus];
function check(read: (v: number) => { interpretation?: { en: string }; status: FieldStatus }, rows: Row[], what: string) {
  for (const [v, label, status] of rows) {
    const r = read(v);
    expect(r.interpretation?.en, `${what} = ${v}`).toBe(label);
    expect(r.status, `${what} = ${v} status`).toBe(status);
  }
}

describe('implant site: every threshold, both sides', () => {
  it('bone width: Division C under 2.5 mm, B from 2.5 to under 6, A from 6 (Misch & Judy)', () => {
    check((v) => site({ boneWidth: v }).fields.boneWidth, [
      [2.4, 'Division C: ridge too narrow for an implant without augmentation', 'flag'],
      [2.5, 'Division B: narrow ridge', 'low'],
      [5.9, 'Division B: narrow ridge', 'low'],
      [6, 'Division A: adequate width', 'normal'],
    ], 'boneWidth');
  });

  it('bone height: low under 8 mm, limited from 8 to under 12, adequate from 12', () => {
    check((v) => site({ boneHeight: v }).fields.boneHeight, [
      [7.5, 'Low bone height: short implants or augmentation are usually considered', 'flag'],
      [8, 'Limited bone height', 'low'],
      [11.5, 'Limited bone height', 'low'],
      [12, 'Adequate bone height', 'normal'],
    ], 'boneHeight');
  });

  it('keratinized tissue: under 2 mm is low, 2 mm or more is fine', () => {
    check((v) => site({ keratinized: v }).fields.keratinized, [[1.5, 'Less than 2 mm of keratinized tissue', 'low'], [2, '2 mm or more of keratinized tissue', 'normal']], 'keratinized');
  });

  it('diameter groups: narrow under 3.5, standard from 3.5, wide from 5', () => {
    check((v) => site({ diameter: v }).fields.diameter, [
      [3.4, 'Narrow-diameter implant', 'none'],
      [3.5, 'Standard-diameter implant', 'none'],
      [4.9, 'Standard-diameter implant', 'none'],
      [5, 'Wide-diameter implant', 'none'],
    ], 'diameter');
  });

  it('bone left on each side = (width − diameter) ÷ 2: flagged under 1 mm, thin under 2 mm, fine from 2 mm', () => {
    const margin = (w: number, d: number) => site({ boneWidth: w, diameter: d }).fields.boneEachSide;
    expect(margin(5.9, 4)).toMatchObject({ value: 0.95, status: 'flag' });
    expect(margin(6, 4)).toMatchObject({ value: 1, status: 'low', interpretation: { en: 'Thin bone each side (2 mm or more is preferred, mainly in the esthetic zone)' } });
    expect(margin(7.8, 4)).toMatchObject({ value: 1.9, status: 'low' });
    expect(margin(8, 4)).toMatchObject({ value: 2, status: 'normal' });
    expect(margin(8, 4).derived).toBeUndefined();
    expect(site({ boneWidth: 8 }).fields.boneEachSide.filled).toBe(false);
  });

  it('space to each adjacent tooth = (mesio-distal space − diameter) ÷ 2: flagged under 1.5 mm', () => {
    const clearance = (md: number, d: number) => site({ mdSpace: md, diameter: d }).fields.clearance;
    expect(clearance(7, 4.1)).toMatchObject({ value: 1.45, status: 'flag' });
    expect(clearance(7.1, 4.1)).toMatchObject({ value: 1.5, status: 'normal' });
    expect(clearance(7, 4.1).suggest.map((s) => s.text)).toEqual(['Adjacent tooth angulation']);
  });

  it('distance to the next implant: under 3 mm is flagged', () => {
    check((v) => site({ betweenImplants: v }).fields.betweenImplants, [[2.5, 'Less than 3 mm between implants: the bone and papilla between them are at risk', 'flag'], [3, '3 mm or more between implants', 'normal']], 'betweenImplants');
  });

  it('bone height minus implant length: only negative is flagged', () => {
    expect(site({ boneHeight: 10, length: 10.5 }).fields.lengthMargin).toMatchObject({ value: -0.5, status: 'flag' });
    expect(site({ boneHeight: 10, length: 10 }).fields.lengthMargin).toMatchObject({ value: 0, status: 'none' });
  });

  it('D4 bone is flagged and suggests delayed loading; D1–D3 are not flagged', () => {
    expect(site({ density: 'D4' }).fields.density.status).toBe('flag');
    expect(site({ density: 'D4' }).fields.density.suggest.map((s) => s.text)).toEqual(['Delayed / conventional']);
    for (const d of ['D1', 'D2', 'D3']) expect(site({ density: d }).fields.density.status).toBe('none');
  });

  it('nerve canal and mental foramen: under 2 mm from the apex is flagged; sinus and nasal floor: under 1 mm', () => {
    const notes = (structure: string, d: number) => implantReview({ vitalStructure: structure, vitalDistance: d });
    for (const s of ['ian', 'mental']) {
      expect(notes(s, 1.9).map((n) => [n.key, n.tone]), s).toEqual([['nerve', 'flag']]);
      expect(notes(s, 2), s).toEqual([]);
    }
    expect(notes('ian', 1.9)[0].suggest?.map((x) => x.text)).toEqual(['IAN canal proximity']);
    expect(notes('sinus', 0.9).map((n) => n.key)).toEqual(['floor']);
    expect(notes('sinus', 0.9)[0].suggest?.map((x) => x.text)).toEqual(['Sinus proximity', 'Sinus lift']);
    expect(notes('sinus', 1)).toEqual([]);
    expect(notes('nasal', 0.5).map((n) => n.key)).toEqual(['floor']);
    expect(notes('nasal', 0.5)[0].suggest).toEqual([]);
    // a structure with no distance is a quiet prompt, not a flag; none nearby needs nothing
    expect(implantReview({ vitalStructure: 'ian' }).map((n) => [n.key, n.tone])).toEqual([['vitalMissing', 'info']]);
    expect(implantReview({ vitalStructure: 'none', vitalDistance: 0 })).toEqual([]);
    expect(implantReview({ vitalDistance: 1 })).toEqual([]);
  });

  it('restorative space minimums by restoration type, each tried on both sides', () => {
    const min = { cement: 8, screw: 6, bridge: 8, overdenture: 12, fullArch: 15 };
    for (const [type, need] of Object.entries(min)) {
      expect(implantReview({ restoration: type, restSpace: need - 0.5 }).map((n) => [n.key, n.tone]), `${type} under`).toEqual([['restSpace', 'flag']]);
      expect(implantReview({ restoration: type, restSpace: need }), `${type} exact`).toEqual([]);
    }
    expect(implantReview({ restSpace: 3 })).toEqual([]); // no restoration chosen: nothing to compare with
    expect(implantReview({ restoration: 'cement', restSpace: 7 })[0].text?.en).toBe('Restorative space 7 mm is less than the 8 mm usually needed for this restoration');
    expect(implantReview({ restoration: 'cement', restSpace: 7 })[0].suggest?.map((s) => s.text)).toEqual(['Reduced inter-arch space']);
  });

  it('the review runs inside the widget: flagged prompts count and show, quiet ones are for the form', () => {
    const g = site({ vitalStructure: 'ian', vitalDistance: 1, restoration: 'screw', restSpace: 7, tooth: ['46'] });
    expect(g.notes.map((n) => n.key)).toEqual(['nerve']);
    expect(site({ vitalStructure: 'ian' }).notes.map((n) => n.tone)).toEqual(['info']);
    expect(g.heading).toEqual({ en: 'Site 1 — tooth 46', ar: 'الموضع 1 — السن 46' });
  });
});

describe('implant site: suggestions land in the implant specialty’s real columns and rows', () => {
  const implant = getSpecialty('implant');
  const full = {
    sites: [
      { id: 'a', tooth: ['36'], boneWidth: 5, boneHeight: 7, density: 'D4', keratinized: 1, mdSpace: 6, diameter: 4.8, length: 11, boneHeight2: 1, vitalStructure: 'ian', vitalDistance: 1, timing: 'immediate', loading: 'conventional', grafting: 'sinusLateral', restoration: 'cement', restSpace: 5 },
      { id: 'b', boneWidth: 7, diameter: 3.3, keratinized: 3, loading: 'immediate', grafting: 'gbr', restoration: 'overdenture' },
      { id: 'c', diameter: 5.5, loading: 'early', grafting: 'block', restoration: 'screw' },
      { id: 'd', grafting: 'socket', restoration: 'bridge', vitalStructure: 'sinus', vitalDistance: 0 },
    ],
  };

  it('every chip has a place (problem columns, plan rows) or is a key finding', () => {
    const c = blankCase(implant);
    const s = suggestions(IMPLANT_SCHEMA, full, 'implant');
    expect(s.length).toBeGreaterThan(14);
    expect(s.filter((x) => x.target !== 'findings' && !placementOf(c, implant, x)).map((x) => x.id)).toEqual([]);
    const where = Object.fromEntries(s.map((x) => [`${x.target}: ${x.text}`, placementOf(c, implant, x)?.where]));
    expect(where).toMatchObject({
      'problem: Insufficient bone width': 'Bone & soft tissue',
      'problem: Insufficient bone height': 'Bone & soft tissue',
      'problem: IAN canal proximity': 'Bone & soft tissue',
      'problem: Sinus proximity': 'Bone & soft tissue',
      'problem: Inadequate keratinized tissue': 'Bone & soft tissue',
      'problem: Adequate keratinized tissue': 'Bone & soft tissue',
      'problem: Adjacent tooth angulation': 'Findings',
      'problem: Reduced inter-arch space': 'Findings',
      'problem: Immediate (post-extraction)': 'Edentulous site',
      'plan: GBR / bone graft': 'Bone augmentation',
      'plan: Sinus lift': 'Bone augmentation',
      'plan: Delayed / conventional': 'Loading protocol',
      'plan: Immediate': 'Loading protocol',
      'plan: Early': 'Loading protocol',
      'plan: Narrow diameter': 'Implant system',
      'plan: Standard diameter': 'Implant system',
      'plan: Wide diameter': 'Implant system',
      'plan: Cement-retained crown': 'Prosthesis',
      'plan: Screw-retained crown': 'Prosthesis',
      'plan: Implant bridge': 'Prosthesis',
      'plan: Overdenture': 'Prosthesis',
    });
  });

  it('chips copy the specialty’s own presets so they sit next to the dentist’s usual ones', () => {
    const planPresets = new Map(implant.plan.map((r) => [r.label.toLowerCase(), r.presets]));
    const problemPresets = new Map(implant.problem.map((col) => [col.label.toLowerCase(), col.presets]));
    const notPresets: string[] = [];
    for (const x of suggestions(IMPLANT_SCHEMA, full, 'implant')) {
      if (x.target === 'findings') continue;
      const list = (x.target === 'plan' ? planPresets : problemPresets).get(x.hint[0].toLowerCase()) ?? [];
      if (!list.includes(x.text)) notPresets.push(`${x.target}: ${x.hint[0]}: ${x.text}`);
    }
    // only one new wording: the soft-tissue counterpart of the "Adequate keratinized tissue" preset
    expect(notPresets).toEqual(['problem: Bone & soft tissue: Inadequate keratinized tissue']);
  });

  it('a chip is offered once however many sites suggest it', () => {
    const s = suggestions(IMPLANT_SCHEMA, { sites: [{ id: 'a', boneWidth: 5 }, { id: 'b', boneWidth: 4 }] }, 'implant');
    expect(s.map((x) => x.text)).toEqual(['Insufficient bone width']);
  });
});

describe('implant site: parsing, old data and slides', () => {
  it('tolerates junk and old shapes', () => {
    for (const junk of [undefined, null, 'x', 5, [], { sites: 'x' }, { sites: [null, 3, { boneWidth: 'abc', density: 'D9' }] }]) {
      expect(() => interpret(IMPLANT_SCHEMA, junk)).not.toThrow();
      expect(implantPages(IMPLANT_SCHEMA, junk, 'en')).toEqual([]);
    }
    const d = parseWidgetData(IMPLANT_SCHEMA, { sites: [{ id: 'a', boneWidth: '6,5', diameter: 99, tooth: ['36', '46'], density: 'D3', boneEachSide: 5 }] });
    // a single-tooth field keeps the first in chart order (the others are kept aside); a calculated value is never stored; an impossible diameter is kept but flagged
    expect(d.sites).toEqual([{ id: 'a', boneWidth: 6.5, tooth: ['46'], density: 'D3', _flagged: { diameter: 99, tooth: ['36'] } }]);
  });

  it('makes one slide per site that has data, titled with the site, with flagged values and calculated rows', () => {
    const pages = implantPages(IMPLANT_SCHEMA, { sites: [{ id: 'a', tooth: ['36'], boneWidth: 5.9, diameter: 4, boneHeight: 9, vitalStructure: 'ian', vitalDistance: 1.5, restoration: 'cement', restSpace: 7 }, { id: 'e' }, { id: 'b', boneWidth: 8 }] }, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Site 1 — tooth 36', 'Site 3']);
    const t = pages[0].table;
    expect(t.head).toEqual(['Measure', 'Value', 'Norm', 'Interpretation'].filter((h) => t.head.includes(h)));
    const row = (label: RegExp) => t.rows.find((r) => label.test(typeof r[0] === 'string' ? r[0] : r[0].text))!;
    expect(row(/^Bone width/)[1]).toMatchObject({ text: '5.9 mm', flag: true });
    expect(row(/^Bone left on each side/)[1]).toMatchObject({ text: '0.95 mm', flag: true });
    const checks = t.rows.filter((r) => r[0] === 'Check').map((r) => (r[r.length - 1] as { text: string }).text);
    expect(checks).toEqual(['Less than 2 mm from the nerve canal: keep a 2 mm safety zone', 'Restorative space 7 mm is less than the 8 mm usually needed for this restoration']);
    expect(pages[1].table.rows).toHaveLength(1); // the width, and nothing else (the tooth is in the slide title)
  });

  it('speaks Arabic on the slide', () => {
    const pages = implantPages(IMPLANT_SCHEMA, { sites: [{ id: 'a', boneWidth: 2, tooth: ['36'] }] }, 'ar');
    expect(pages[0].suffix).toBe('الموضع 1 — السن 36');
    expect(pages[0].table.head[0]).toBe('القياس');
    expect(JSON.stringify(pages[0].table.rows)).toContain('Division C');
  });
});

describe('canal presets by tooth type', () => {
  it('offers the usual canal names for each kind of tooth, permanent and primary', () => {
    const cases: [string, string[]][] = [
      ['11', ['Main']], ['23', ['Main']], ['31', ['Main', 'L']], ['42', ['Main', 'L']], ['13', ['Main']], ['33', ['Main']],
      ['14', ['B', 'P']], ['25', ['Main', 'B', 'P']], ['34', ['Main', 'L']], ['45', ['Main', 'L']],
      ['16', ['MB1', 'MB2', 'DB', 'P']], ['27', ['MB1', 'MB2', 'DB', 'P']], ['18', ['MB1', 'MB2', 'DB', 'P']],
      ['36', ['MB', 'ML', 'D', 'DB', 'DL']], ['47', ['MB', 'ML', 'D', 'DB', 'DL']],
      ['51', ['Main']], ['53', ['Main']], ['54', ['MB', 'DB', 'P']], ['65', ['MB', 'DB', 'P']], ['74', ['MB', 'ML', 'D']], ['85', ['MB', 'ML', 'D']],
    ];
    for (const [fdi, names] of cases) expect(canalPresets(fdi), fdi).toEqual(names);
    expect(canalPresets('')).toEqual([]);
    expect(canalPresets('99')).toEqual([]);
  });

  it('quick-add offers only the names not recorded yet, ignoring case', () => {
    expect(canalQuickAdd({ tooth: ['16'] }).map((q) => q.label)).toEqual(['MB1', 'MB2', 'DB', 'P']);
    expect(canalQuickAdd({ tooth: ['16'], canals: [{ name: 'mb1' }, { name: 'DB ' }] }).map((q) => q.label)).toEqual(['MB2', 'P']);
    expect(canalQuickAdd({ tooth: ['16'] })[1].values).toEqual({ name: 'MB2' });
    expect(canalQuickAdd({})).toEqual([]);
    expect(canalQuickAdd({ tooth: [] })).toEqual([]);
  });
});

describe('canals: completeness prompts and suggestions', () => {
  const keys = (g: Record<string, unknown>) => canalReview(g).map((n) => `${n.key}:${n.tone}`);

  it('asks about MB2 for an upper first molar that has canals but none called MB2 — gently', () => {
    expect(keys({ tooth: ['16'], canals: [{ name: 'MB1' }, { name: 'DB' }, { name: 'P' }] })).toContain('mb2:info');
    expect(keys({ tooth: ['26'], canals: [{ name: 'MB1', wl: 20 }] })).toContain('mb2:info');
    expect(keys({ tooth: ['16'], canals: [{ name: 'MB1' }, { name: 'mb2' }] })).not.toContain('mb2:info');
    expect(keys({ tooth: ['17'], canals: [{ name: 'MB1' }] })).not.toContain('mb2:info'); // second molar: no prompt
    expect(keys({ tooth: ['36'], canals: [{ name: 'MB' }] })).not.toContain('mb2:info');
    expect(canalReview({ tooth: ['16'], canals: [{ name: 'MB1' }] }).find((n) => n.key === 'mb2')!.text?.en).toBe('MB2 not recorded for an upper first molar: confirm');
    expect(canalReview({ tooth: ['16'], canals: [{ name: 'MB1' }] }).every((n) => n.tone === 'info')).toBe(true);
  });

  it('says when no canal is recorded yet, and which canals have no working length', () => {
    expect(keys({ tooth: ['16'] })).toEqual(['noCanals:info']);
    expect(keys({})).toEqual([]); // no tooth chosen yet: nothing to say
    expect(canalReview({ tooth: ['36'], canals: [{ name: 'MB', wl: 20 }, { name: 'ML' }, { name: 'D' }] }).find((n) => n.key === 'wl')!.text?.en).toBe('Working length not recorded for ML, D');
  });

  it('never puts a prompt on a slide: the table of a tooth with only prompts is empty', () => {
    const g = tooth({ tooth: ['16'] });
    expect(g.notes.map((n) => n.key)).toEqual(['noCanals']);
    expect(canalPages(CANALS_SCHEMA, { teeth: [{ id: 't', tooth: ['16'], canals: [{ id: 'c', name: 'MB1' }] }] }, 'en').flatMap((p) => p.table.rows.flat().map((c) => (typeof c === 'string' ? c : c.text))).join('|')).not.toContain('MB2 not recorded');
  });

  it('suggests NaOCl + EDTA when both are used, and the technique from the file system text', () => {
    const n = (g: Record<string, unknown>) => canalReview(g).find((x) => x.key === 'protocol')?.suggest?.map((s) => s.text);
    expect(n({ tooth: ['16'], canals: [{ irrigation: ['naocl', 'edta'] }] })).toEqual(['NaOCl + EDTA']);
    expect(n({ tooth: ['16'], canals: [{ irrigation: ['naocl'] }, { irrigation: ['edta'] }] })).toEqual(['NaOCl + EDTA']); // across canals
    expect(n({ tooth: ['16'], canals: [{ irrigation: ['naocl'] }] })).toBeUndefined();
    expect(n({ tooth: ['16'], canals: [{ system: 'ProTaper Gold' }] })).toEqual(['Rotary NiTi']);
    expect(n({ tooth: ['16'], canals: [{ system: 'HyFlex EDM' }] })).toEqual(['Rotary NiTi']);
    expect(n({ tooth: ['16'], canals: [{ system: 'WaveOne Gold' }] })).toEqual(['Reciprocating']);
    expect(n({ tooth: ['16'], canals: [{ system: 'Reciproc Blue' }] })).toEqual(['Reciprocating']);
    expect(n({ tooth: ['16'], canals: [{ system: 'Hand K-files' }] })).toBeUndefined();
  });
});

describe('canals: working length, ranges and suggestions in the endo specialty', () => {
  it('stores 5–35 mm, marks anything outside 8–30 mm “please re-check”, and each edge is tried on both sides', () => {
    expect(parseWidgetData(CANALS_SCHEMA, { teeth: [{ id: 't', canals: [{ id: 'c', wl: 4.5 }] }] }).teeth).toEqual([{ id: 't', canals: [{ id: 'c', _flagged: { wl: 4.5 } }] }]); // refused as a slip, but kept aside
    expect(parseWidgetData(CANALS_SCHEMA, { teeth: [{ id: 't', canals: [{ id: 'c', wl: 35.5 }] }] }).teeth).toEqual([{ id: 't', canals: [{ id: 'c', _flagged: { wl: 35.5 } }] }]);
    check((v) => canal({ wl: v }).fields.wl, [
      [5, 'Unusually short: please re-check the measurement', 'low'],
      [7.5, 'Unusually short: please re-check the measurement', 'low'],
      [8, undefined, 'normal'],
      [21.5, undefined, 'normal'],
      [30, undefined, 'normal'],
      [30.5, 'Unusually long: please re-check the measurement', 'high'],
      [35, 'Unusually long: please re-check the measurement', 'high'],
    ], 'wl');
  });

  it('the number of visits suggests single or multiple visits', () => {
    expect(tooth({ visits: 1 }).fields.visits.suggest.map((s) => s.text)).toEqual(['Single visit']);
    expect(tooth({ visits: 3 }).fields.visits.suggest.map((s) => s.text)).toEqual(['Multiple visits']);
  });

  it('every chip has a place in the endo specialty and copies its presets', () => {
    const endo = getSpecialty('endo');
    const c = blankCase(endo);
    const data = {
      teeth: [
        { id: 'a', tooth: ['16'], pulpal: 'treated', periapical: 'aaa', visits: 2, restoration: 'postCore', canals: [{ id: 'c1', name: 'MB1', system: 'ProTaper', irrigation: ['naocl', 'edta', 'chx', 'activation'] }] },
        { id: 'b', tooth: ['26'], pulpal: 'sip', periapical: 'caa', visits: 1, restoration: 'onlay', canals: [{ id: 'c2', name: 'MB1', system: 'WaveOne' }] },
        { id: 'c', tooth: ['36'], pulpal: 'necrosis', periapical: 'sap', restoration: 'crown' },
        { id: 'd', tooth: ['46'], pulpal: 'initiated', periapical: 'osteitis', restoration: 'composite' },
        { id: 'e', tooth: ['11'], pulpal: 'reversible', periapical: 'aap' },
        { id: 'f', tooth: ['12'], pulpal: 'aip', periapical: 'normal' },
      ],
    };
    const s = suggestions(CANALS_SCHEMA, data, 'endo');
    expect(s.length).toBeGreaterThan(18);
    const planPresets = new Map(endo.plan.map((r) => [r.label.toLowerCase(), r.presets]));
    const problemPresets = new Map(endo.problem.map((col) => [col.label.toLowerCase(), col.presets]));
    const bad: string[] = [];
    for (const x of s) {
      if (!placementOf(c, endo, x)) bad.push(`no place: ${x.id}`);
      const list = (x.target === 'plan' ? planPresets : problemPresets).get(x.hint[0].toLowerCase()) ?? [];
      if (!list.includes(x.text)) bad.push(`not a preset: ${x.hint[0]}: ${x.text}`);
    }
    expect(bad).toEqual([]);
    expect(s.map((x) => x.text)).toEqual(expect.arrayContaining(['Non-surgical retreatment', 'NaOCl + EDTA', 'Rotary NiTi', 'Reciprocating', 'Ultrasonic activation', 'Chlorhexidine final rinse', 'Post & core + crown', 'Single visit', 'Multiple visits']));
  });
});

describe('canals: tolerant parsing and the slides', () => {
  it('survives junk and keeps unknown keys inside a canal', () => {
    for (const junk of [undefined, null, 'x', [], { teeth: 'x' }, { teeth: [{ canals: 'x' }] }, { teeth: [{ canals: [5, null] }] }]) {
      expect(() => interpret(CANALS_SCHEMA, junk)).not.toThrow();
      expect(canalPages(CANALS_SCHEMA, junk, 'en')).toEqual([]);
    }
    const d = parseWidgetData(CANALS_SCHEMA, { teeth: [{ id: 't', tooth: ['16', '26'], pulpal: 'x', canals: [{ id: 'c', name: 'MB1', future: 'keep', taper: '06', irrigation: ['naocl', 'oops'] }] }] });
    expect(d.teeth).toEqual([{ id: 't', tooth: ['16'], _flagged: { tooth: ['26'], pulpal: 'x' }, canals: [{ id: 'c', future: 'keep', name: 'MB1', taper: '06', irrigation: ['naocl'], _flagged: { irrigation: ['oops'] } }] }]);
  });

  const full = {
    teeth: [
      { id: 'a', tooth: ['16'], pulpal: 'necrosis', periapical: 'sap', rubberDam: 'yes', visits: 2, restoration: 'crown', recall: '6m', canals: [{ id: 'c1', name: 'MB1', refPoint: 'Mesiobuccal cusp tip', wl: 20.5, maf: 25, taper: '06', system: 'ProTaper Gold', irrigation: ['naocl', 'edta'], medicament: 'caoh', obturation: 'warm', sealer: 'AH Plus' }, { id: 'c2', name: 'DB', wl: 7 }] },
      { id: 'b', tooth: ['36'], pulpal: 'sip' },
      { id: 'c', tooth: ['46'] },
    ],
  };

  it('makes a slide per tooth with a row per canal, leaves out columns nobody filled, and flags an unusual length', () => {
    const pages = canalPages(CANALS_SCHEMA, full, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Tooth 16', 'Tooth 36']); // tooth 46 has nothing; 36 has no canal so it is a plain table
    const t = pages[0].table;
    expect(t.head).toEqual(['Canal', 'Reference point', 'Working length', 'MAF (ISO)', 'Taper', 'Technique', 'Irrigation', 'Medicament', 'Obturation', 'Sealer']);
    expect(t.rows).toHaveLength(2);
    const c = (text: string, flag = false) => ({ text, flag });
    expect(t.rows[0]).toEqual([c('MB1'), c('Mesiobuccal cusp tip'), c('20.5 mm'), c('25'), c('.06'), c('ProTaper Gold'), c('NaOCl, EDTA'), c('Calcium hydroxide'), c('Warm vertical compaction'), c('AH Plus')]);
    expect(t.rows[1]).toEqual([c('DB'), '', c('7 mm', true), '', '', '', '', '', '', '']);
    expect(t.colW).toHaveLength(10);
    expect(pages[0].note).toBe('Pulpal diagnosis: Pulp necrosis  ·  Periapical diagnosis: Symptomatic apical periodontitis  ·  Rubber dam: Used  ·  Number of visits: 2  ·  Final restoration: Full crown  ·  Recall: 6 months');
    const plain = pages[1].table;
    expect(plain.head).toEqual(['Measure', 'Value', 'Interpretation']);
    expect(plain.rows).toEqual([['Pulpal diagnosis', { text: 'Symptomatic irreversible pulpitis', flag: false }, { text: '', flag: false }]]);
    // only the columns with something in them
    const slim = canalPages(CANALS_SCHEMA, { teeth: [{ id: 'a', tooth: ['11'], canals: [{ id: 'c', name: 'Main', wl: 22 }] }] }, 'en')[0].table;
    expect(slim.head).toEqual(['Canal', 'Working length']);
  });

  it('speaks Arabic', () => {
    const pages = canalPages(CANALS_SCHEMA, full, 'ar');
    expect(pages[0].suffix).toBe('السن 16');
    expect(pages[0].table.head.slice(0, 3)).toEqual(['القناة', 'نقطة المرجع', 'طول العمل']);
    expect(pages[0].note).toContain('تشخيص اللب: نخر اللب');
  });
});

describe('the review document lists both widgets, with a source for every measure', () => {
  it('has the implant and canal rows and no duplicate measure inside a widget', () => {
    for (const w of ['perioChart', 'implantSite', 'canals'] as const) {
      const rows = CLINICAL_NORMS.filter((r) => r.widget === w);
      expect(rows.length, w).toBeGreaterThan(8);
      expect(new Set(rows.map((r) => r.key)).size, w).toBe(rows.length);
      for (const r of rows) expect(r.source, `${w}.${r.key}`).toBeTruthy();
    }
  });
});

describe('wording is complete in both languages', () => {
  const every = (fields: readonly Field[], out: Field[] = []): Field[] => {
    for (const f of fields) {
      out.push(f);
      if (f.kind === 'repeat') every(f.fields, out);
    }
    return out;
  };
  it('every field, band and option of the three new records has English and Arabic text', () => {
    for (const f of every([...IMPLANT_SITE_FIELDS, ...TOOTH_FIELDS, ...CANAL_FIELDS])) {
      expect(f.label.en && f.label.ar, f.key).toBeTruthy();
      if ('bands' in f) for (const b of f.bands ?? []) expect(b.label.en && b.label.ar, `${f.key}: ${b.label.en}`).toBeTruthy();
      if (f.kind === 'select') for (const o of f.options) expect(o.label.en && o.label.ar, `${f.key}: ${o.value}`).toBeTruthy();
    }
  });
});
