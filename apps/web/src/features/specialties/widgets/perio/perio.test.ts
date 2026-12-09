import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { PERIO_NORMS, PERIO_WORDS } from '../norms.perio';
import {
  absentTeeth,
  canHaveFurcation,
  chartTeeth,
  chartingPath,
  displaySites,
  hasPerioData,
  parsePerioChart,
  setFurcation,
  setMobility,
  setPd,
  setPlaque,
  setRecession,
  siteName,
  surfaceTeeth,
  toggleBop,
  type PerioChartData,
  type SiteIndex,
} from './model';
import { summarizePerio, pct } from './summary';
import { assessPerio, hasNonAdjacent, perioSuggestions } from './staging';
import { perioArchSvg } from './printSvg';
import { archRows, perioContext, perioImages, summaryRows, summaryTable } from './table';

/** A chart from { tooth: { pd: [6 numbers or null], bop: [site numbers], recB, recL, mob, fur } }. */
function chart(teeth: Record<string, Partial<{ pd: (number | null)[]; bop: number[]; recB: number; recL: number; mob: number; fur: number; plaque: boolean }>>, extra: Record<string, unknown> = {}): PerioChartData {
  return parsePerioChart({ formatVersion: 1, teeth, ...extra });
}
const all28 = chartTeeth(parsePerioChart({}), new Set());
const flat = (n: number | null) => Array<number | null>(6).fill(n);

describe('reading a stored chart', () => {
  it('keeps clean values, drops what it cannot read, and never throws', () => {
    const d = parsePerioChart({
      formatVersion: 7,
      teeth: {
        '16': { pd: [3, '4', 15, 16, -1, 2.5, 9], bop: [0, 0, 5, 9, 'x'], recB: '2', recL: 20, mob: 2, fur: 3, plaque: true },
        '11': { pd: [], bop: [], fur: 2 }, // nothing left once the furcation is refused on an incisor
        '55': { pd: [3, 3, 3, 3, 3, 3] }, // a primary tooth is not charted
        '99': { pd: [3] },
        '26': 'junk',
      },
      future: 'keep',
      smoking: 'heavy',
      diabetes: 'maybe',
      thirdMolars: 'yes',
      system: 'Palmer',
    });
    expect(Object.keys(d.teeth)).toEqual(['16']);
    expect(d.teeth['16']).toEqual({ pd: [3, 4, 15, null, null, null], bop: [0, 5], recB: 2, mob: 2, fur: 3, plaque: true });
    expect(d.future).toBe('keep');
    expect(d.smoking).toBe('heavy');
    expect(d.diabetes).toBeUndefined();
    expect(d.thirdMolars).toBeUndefined();
    expect(d.system).toBe('Palmer');
    expect(d.formatVersion).toBe(1);
    for (const junk of [undefined, null, 'x', 7, [], [1]]) expect(parsePerioChart(junk)).toEqual({ formatVersion: 1, teeth: {} });
  });

  it('knows what is data: a reading, a modifier, but not an empty tooth', () => {
    expect(hasPerioData(undefined)).toBe(false);
    expect(hasPerioData({ teeth: { '16': { pd: [] } } })).toBe(false);
    expect(hasPerioData({ teeth: { '16': { pd: [3] } } })).toBe(true);
    expect(hasPerioData({ teeth: { '16': { recB: 0 } } })).toBe(true); // a recession of 0 is an answer
    expect(hasPerioData({ smoking: 'light' })).toBe(true);
  });

  it('furcation is only for molars and upper premolars', () => {
    expect(['16', '17', '36', '48', '14', '15', '24'].every(canHaveFurcation)).toBe(true);
    expect(['11', '13', '34', '35', '44', '55'].some(canHaveFurcation)).toBe(false);
  });
});

describe('which teeth are on the chart', () => {
  it('has 28 teeth; third molars join when switched on or when they already have readings', () => {
    expect(all28).toHaveLength(28);
    expect(all28).not.toContain('18');
    expect(chartTeeth(parsePerioChart({ thirdMolars: true }), new Set())).toHaveLength(32);
    expect(chartTeeth(parsePerioChart({ teeth: { '38': { pd: [3] } } }), new Set())).toContain('38');
  });

  it('skips teeth the tooth chart says are missing, a bridge pontic or an implant', () => {
    const absent = absentTeeth({ teeth: { '16': { status: ['missing'] }, '25': { status: ['pontic'] }, '36': { status: ['implant'] }, '46': { status: ['caries'] } } });
    expect([...absent].sort()).toEqual(['16', '25', '36']);
    const t = chartTeeth(parsePerioChart({}), absent);
    expect(t).toHaveLength(25);
    expect(t).toContain('46');
    expect(absentTeeth(undefined).size).toBe(0);
  });
});

describe('the standard charting order', () => {
  it('shows each tooth’s three sites left to right as the viewer sees them (distal first on the patient’s right half)', () => {
    expect(displaySites('16', 'buccal')).toEqual([2, 1, 0]); // upper right: DB, B, MB
    expect(displaySites('26', 'buccal')).toEqual([0, 1, 2]); // upper left: MB, B, DB
    expect(displaySites('46', 'lingual')).toEqual([5, 4, 3]);
    expect(displaySites('36', 'lingual')).toEqual([3, 4, 5]);
  });

  it('upper buccal runs patient right → left, and upper palatal comes back, so the probe never jumps', () => {
    const ub = chartingPath('UB', all28);
    const up = chartingPath('UP', all28);
    expect(ub).toHaveLength(42);
    expect(ub.slice(0, 4)).toEqual([{ tooth: '17', site: 2 }, { tooth: '17', site: 1 }, { tooth: '17', site: 0 }, { tooth: '16', site: 2 }]);
    expect(ub.at(-1)).toEqual({ tooth: '27', site: 2 });
    expect(up[0]).toEqual({ tooth: '27', site: 5 });
    expect(up.slice(0, 3)).toEqual([{ tooth: '27', site: 5 }, { tooth: '27', site: 4 }, { tooth: '27', site: 3 }]);
    expect(up.at(-1)).toEqual({ tooth: '17', site: 5 });
    // the last site of one surface is next to the first of the next
    expect(ub.at(-1)!.tooth).toBe(up[0].tooth);
  });

  it('lower lingual starts at the patient’s right, lower buccal comes back', () => {
    const ll = chartingPath('LL', all28);
    const lb = chartingPath('LB', all28);
    expect(ll[0]).toEqual({ tooth: '47', site: 5 });
    expect(ll.at(-1)).toEqual({ tooth: '37', site: 5 });
    expect(lb[0]).toEqual({ tooth: '37', site: 2 });
    expect(lb.at(-1)).toEqual({ tooth: '47', site: 2 });
    expect(ll.at(-1)!.tooth).toBe(lb[0].tooth);
  });

  it('every site of every present tooth is visited once, and absent teeth are skipped', () => {
    const present = all28.filter((t) => t !== '16' && t !== '26');
    for (const s of ['UB', 'UP', 'LL', 'LB'] as const) {
      const path = chartingPath(s, present);
      expect(new Set(path.map((p) => `${p.tooth}.${p.site}`)).size).toBe(path.length);
      expect(path.some((p) => p.tooth === '16')).toBe(false);
    }
    expect(chartingPath('UB', present)).toHaveLength(36);
    expect(surfaceTeeth('UB', present).slice(0, 3)).toEqual(['17', '15', '14']);
    expect(chartingPath('UB', [])).toEqual([]);
  });

  it('names the sites; the upper arch says palatal', () => {
    expect([0, 1, 2, 3, 4, 5].map((s) => siteName(s as SiteIndex, true))).toEqual(['MB', 'B', 'DB', 'MP', 'P', 'DP']);
    expect([3, 4, 5].map((s) => siteName(s as SiteIndex, false))).toEqual(['ML', 'L', 'DL']);
  });
});

describe('edits return a new chart and keep it tidy', () => {
  it('sets, clamps and clears a probing depth, and removes a tooth that ends up empty', () => {
    const base = chart({});
    const a = setPd(base, '16', 2, 5);
    expect(a.teeth['16'].pd[2]).toBe(5);
    expect(base.teeth['16']).toBeUndefined(); // the input is not changed
    expect(setPd(a, '16', 2, 99).teeth['16'].pd[2]).toBe(PERIO_NORMS.maxPd);
    expect(setPd(a, '16', 2, -3).teeth['16'].pd[2]).toBe(0);
    expect(setPd(a, '16', 2, null).teeth['16']).toBeUndefined();
    expect(setPd(base, '55', 0, 3)).toBe(base); // primary tooth: refused
  });

  it('toggles bleeding on and off in site order', () => {
    let d = toggleBop(chart({}), '16', 4);
    d = toggleBop(d, '16', 1);
    expect(d.teeth['16'].bop).toEqual([1, 4]);
    d = toggleBop(toggleBop(d, '16', 1), '16', 4);
    expect(d.teeth['16']).toBeUndefined();
  });

  it('keeps a recession of 0 (it is an answer), clears it on request, and sets mobility, furcation and plaque', () => {
    let d = setRecession(chart({}), '16', 'buccal', 0);
    expect(d.teeth['16'].recB).toBe(0);
    d = setRecession(d, '16', 'lingual', 3);
    expect(d.teeth['16'].recL).toBe(3);
    d = setMobility(d, '16', 2);
    d = setFurcation(d, '16', 2);
    d = setPlaque(d, '16', true);
    expect(d.teeth['16']).toMatchObject({ recB: 0, recL: 3, mob: 2, fur: 2, plaque: true });
    expect(setFurcation(chart({}), '11', 2).teeth['11']).toBeUndefined();
    d = setMobility(setFurcation(setPlaque(setRecession(setRecession(d, '16', 'buccal', undefined), '16', 'lingual', undefined), '16', false), '16', 0), '16', 0);
    expect(d.teeth['16']).toBeUndefined();
  });
});

describe('the summary maths', () => {
  const d = chart({
    '16': { pd: [3, 4, 6, 2, 3, 3], bop: [1, 2] },
    '15': { pd: [2, 2, 2, 2, 2, 2], bop: [] },
    '26': { pd: [5, 3, 3, 3, 3, 3], bop: [0], mob: 2, fur: 1, plaque: true, recB: 1 },
    '36': { pd: [null, null, null, 7, null, null], bop: [3] },
    '47': { bop: [0] }, // bleeding without a depth is not counted
  });
  const s = summarizePerio(d, chartTeeth(d, new Set()));

  it('counts teeth, sites, bleeding, pockets and the mean', () => {
    expect(s.teeth).toBe(28);
    expect(s.teethProbed).toBe(4);
    expect(s.sitesProbed).toBe(6 + 6 + 6 + 1);
    expect(s.sitesBop).toBe(2 + 0 + 1 + 1);
    expect(s.bopPct).toBe(pct(4, 19));
    expect(s.sites4).toBe(4); // 4, 6, 5, 7
    expect(s.sites6).toBe(2); // 6 and 7
    expect(s.pct4).toBe(pct(4, 19));
    expect(s.meanPd).toBe(Math.round(((3 + 4 + 6 + 2 + 3 + 3 + 12 + 5 + 15 + 7) / 19) * 10) / 10);
    expect(s.teethPocket4).toEqual(['16', '26', '36']);
    expect(s.teethPocket6).toEqual(['16', '36']);
  });

  it('finds the deepest site (the first one when two tie), mobility, furcation, plaque and recession', () => {
    expect(s.deepest).toEqual({ tooth: '36', site: 3, pd: 7 });
    expect(summarizePerio(chart({ '16': { pd: [3, 6, 3, 3, 3, 3] }, '17': { pd: [3, 3, 3, 6, 3, 3] } }), ['17', '16']).deepest).toEqual({ tooth: '17', site: 3, pd: 6 });
    expect(s.mobility).toEqual([{ tooth: '26', grade: 2 }]);
    expect(s.furcation).toEqual([{ tooth: '26', degree: 1 }]);
    expect(s.plaqueTeeth).toBe(1);
    expect(s.recessionTeeth).toBe(1);
  });

  it('is exact on whole numbers: 3 of 30 sites is exactly 10 %', () => {
    expect(pct(3, 30)).toBe(10);
    expect(pct(1, 3)).toBe(33.33);
    expect(pct(0, 0)).toBeNull();
  });

  it('counts only the teeth it is given (absent teeth do not count), and an empty chart gives nulls', () => {
    const only = summarizePerio(d, ['16']);
    expect(only.teeth).toBe(1);
    expect(only.sitesProbed).toBe(6);
    const e = summarizePerio(chart({}), all28);
    expect(e).toMatchObject({ sitesProbed: 0, bopPct: null, meanPd: null, deepest: null, teethProbed: 0 });
  });

  it('colours: the pocket limits are 4 and 6 mm, each tried on both sides', () => {
    for (const [pd, sites4, sites6] of [[3, 0, 0], [4, 1, 0], [5, 1, 0], [6, 1, 1], [7, 1, 1]] as const) {
      const x = summarizePerio(chart({ '16': { pd: [pd, null, null, null, null, null] } }), ['16']);
      expect([x.sites4, x.sites6], `PD ${pd}`).toEqual([sites4, sites6]);
    }
  });
});

describe('gingival pattern (Chapple 2018)', () => {
  /** n of 20 sites bleeding, no pocket; `deep` puts one site at 4 mm. */
  const withBop = (bleeding: number, deep = false) => {
    const t: Record<string, { pd: number[]; bop: number[] }> = { '16': { pd: flat(2) as number[], bop: [] }, '15': { pd: flat(2) as number[], bop: [] }, '14': { pd: flat(2) as number[], bop: [] } };
    const sites = ['16', '15', '14'].flatMap((f) => [0, 1, 2, 3, 4, 5].map((s) => [f, s] as const)).slice(0, 18);
    sites.slice(0, bleeding).forEach(([f, s]) => t[f].bop.push(s));
    if (deep) t['16'].pd[0] = 4;
    return chart(t);
  };
  const g = (d: PerioChartData) => assessPerio(d, ['16', '15', '14']).gingival;

  it('under 10 % is health, 10–30 % localized, over 30 % generalized (18 sites: 1 = 5.6 %, 2 = 11 %, 5 = 27.8 %, 6 = 33 %)', () => {
    expect(g(withBop(0))).toBe('health');
    expect(g(withBop(1))).toBe('health');
    expect(g(withBop(2))).toBe('gingivitisLocalized');
    expect(g(withBop(5))).toBe('gingivitisLocalized');
    expect(g(withBop(6))).toBe('gingivitisGeneralized');
  });

  it('the exact edges: 10 % is localized, 30 % is still localized, just over is generalized', () => {
    const mk = (n: number, of: number) => {
      const teeth = ['17', '16', '15', '14', '13', '12', '11'].slice(0, Math.ceil(of / 6));
      const t: Record<string, { pd: number[]; bop: number[] }> = {};
      let left = n;
      let sites = of;
      for (const f of teeth) {
        const pd = [0, 1, 2, 3, 4, 5].slice(0, Math.min(6, sites)).map(() => 2);
        sites -= pd.length;
        const bop = pd.map((_, i) => i).slice(0, Math.min(left, pd.length));
        left -= bop.length;
        t[f] = { pd, bop };
      }
      return { d: chart(t), teeth };
    };
    const a = mk(3, 30);
    expect(assessPerio(a.d, a.teeth).gingival).toBe('gingivitisLocalized'); // exactly 10 %
    const b = mk(9, 30);
    expect(assessPerio(b.d, b.teeth).gingival).toBe('gingivitisLocalized'); // exactly 30 %
    const c = mk(10, 30);
    expect(assessPerio(c.d, c.teeth).gingival).toBe('gingivitisGeneralized'); // 33 %
    const e = mk(2, 30);
    expect(assessPerio(e.d, e.teeth).gingival).toBe('health'); // 6.7 %
  });

  it('a pocket of 4 mm means the gingivitis wording is not used', () => {
    expect(g(withBop(10, true))).toBe('pockets');
    expect(g(chart({}))).toBe('none');
  });
});

describe('extent of pockets (30 % of teeth)', () => {
  const teeth10 = ['17', '16', '15', '14', '13', '12', '11', '21', '22', '23'];
  const base = Object.fromEntries(teeth10.map((t) => [t, { pd: flat(2) as number[] }]));
  const withPockets = (n: number) => chart({ ...base, ...Object.fromEntries(teeth10.slice(0, n).map((t) => [t, { pd: [2, 5, 2, 2, 2, 2] }])) });

  it('under 30 % of probed teeth is localized, 30 % or more is generalized', () => {
    expect(assessPerio(withPockets(0), teeth10).extent).toBeNull();
    expect(assessPerio(withPockets(2), teeth10).extent).toMatchObject({ kind: 'localized', teeth: 2, of: 10, pct: 20 });
    expect(assessPerio(withPockets(3), teeth10).extent).toMatchObject({ kind: 'generalized', pct: 30 });
    expect(assessPerio(withPockets(10), teeth10).extent?.kind).toBe('generalized');
  });
});

describe('periodontitis stage: only as far as the data honestly goes', () => {
  /** Two teeth with a buccal pocket; `rec` puts a recession on both sides of both teeth. */
  const two = (opts: { rec?: number; mid?: number; inter?: number; mob?: number; fur?: number }) => {
    const mid = opts.mid ?? 4;
    const inter = opts.inter ?? 3;
    const rec = opts.rec;
    const mk = (extra: Record<string, number> = {}) => ({ pd: [inter, mid, inter, inter, 2, inter], ...(rec !== undefined ? { recB: rec, recL: rec } : {}), ...extra });
    return chart({ '16': mk(), '26': mk({ ...(opts.mob ? { mob: opts.mob } : {}), ...(opts.fur ? { fur: opts.fur } : {}) }) });
  };
  const teeth = ['16', '26'];
  const stageOf = (d: PerioChartData) => assessPerio(d, teeth).stage;

  it('with no margin positions and no bone loss it says what it needs and picks no stage, and offers no stage chip', () => {
    const d = two({});
    const a = assessPerio(d, teeth);
    expect(a.caseDefinition).toBe('needsCal');
    expect(a.stage.state).toBe('needsData');
    expect(a.stage.stage).toBeUndefined();
    expect(a.stage.text.en).toBe(PERIO_WORDS.stageNeedsData.en);
    expect(a.stage.text.en).toContain('probing depth alone is not enough');
    expect(a.chips.map((c) => c.text).filter((t) => /Stage/.test(t))).toEqual([]);
  });

  it('even with deep pockets and furcation it lists the complexity factors but still picks no stage', () => {
    const d = chart({ '16': { pd: [3, 7, 3, 3, 3, 3], fur: 3 }, '26': { pd: [3, 6, 3, 3, 3, 3], mob: 2 } });
    const a = assessPerio(d, teeth);
    expect(a.stage.state).toBe('needsData');
    expect(a.stage.factors.map((f) => f.key)).toEqual(['pd6', 'furcation', 'mobility']);
    expect(a.stage.factors[0].text.en).toBe('Pockets of 6 mm or more at 2 sites (Stage III complexity factor)');
    expect(a.stage.factors[1].text.en).toContain('Furcation degree II or III on 16');
    expect(a.chips.some((c) => /Stage I/.test(c.text))).toBe(false);
  });

  it('with recession on both sides of every tooth the stage follows the greatest interdental CAL: 1–2 → I, 3–4 → II, 5 or more → III', () => {
    for (const [inter, rec, n] of [[2, 0, 1], [1, 0, 1], [3, 0, 2], [3, 1, 2], [4, 0, 2], [3, 2, 3], [5, 0, 3]] as const) {
      const a = assessPerio(two({ inter, rec }), teeth);
      expect(a.attachment.complete).toBe(true);
      expect(a.stage, `PD ${inter} + rec ${rec}`).toMatchObject({ state: 'derived', stage: n });
    }
    expect(stageOf(two({ inter: 3, rec: 0 })).text.en).toBe('Stage II (greatest estimated interdental attachment loss 3 mm, from probing depth plus the margin position entered)');
    expect(stageOf(two({ inter: 3, rec: 0 })).basis).toBe('cal');
  });

  it('the case definition needs 2 teeth with a buccal / oral site of 4 mm or more and CAL of 3 mm or more', () => {
    expect(assessPerio(two({ rec: 0 }), teeth).caseDefinition).toBe('met');
    // no pocket and a margin above the CEJ: no attachment loss at all, so no case and no stage
    expect(assessPerio(two({ rec: -3, mid: 3 }), teeth).caseDefinition).toBe('none');
    // one tooth only: neither arm (the buccal arm needs two teeth, the interdental arm two non-adjacent teeth)
    const oneOnly = chart({ '16': { pd: [3, 5, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 3, 3, 3, 3, 3], recB: -3, recL: -3 } });
    expect(assessPerio(oneOnly, teeth).caseDefinition).toBe('none');
    const lingual = chart({ '16': { pd: [3, 3, 3, 3, 4, 3], recB: 0, recL: 0 }, '26': { pd: [3, 3, 3, 3, 4, 3], recB: 0, recL: 0 } });
    expect(assessPerio(lingual, teeth).caseDefinition).toBe('met'); // the oral site counts too
    // pockets on 2 teeth with the margin 2 mm above the CEJ: a pseudo-pocket, the loss is under 3 mm and interdental loss is only 1 mm at the pocket site
    const pseudo = chart({ '16': { pd: [3, 4, 3, 3, 3, 3], recB: -2, recL: -3 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: -2, recL: -3 } });
    expect(assessPerio(pseudo, teeth).attachment.maxCal).toBe(1);
    expect(assessPerio(pseudo, ['16', '26']).caseDefinition).toBe('met'); // 1 mm of interdental loss at two non-adjacent teeth: the interdental arm
    const healthy = chart({ '16': { pd: [3, 4, 3, 3, 3, 3], recB: -3, recL: -3 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: -3, recL: -3 } });
    expect(assessPerio(healthy, teeth).caseDefinition).toBe('notMet');
    expect(assessPerio(healthy, teeth).stage.state).toBe('notApplicable');
    expect(assessPerio(healthy, teeth).stage.text.en).toBe(PERIO_WORDS.noCaseDefinition.en);
    const deep = chart({ '16': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 } });
    expect(assessPerio(deep, teeth).caseDefinition).toBe('met'); // 4 + 0 is 4 mm of loss
    expect(assessPerio(deep, teeth).stage.state).toBe('derived');
  });

  it('a margin that is not entered is unknown, never assumed to be 0: partial recession gives only “at least”, with no chip', () => {
    const d = chart({ '16': { pd: [3, 5, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 5, 3, 3, 3, 3] } });
    const a = assessPerio(d, teeth);
    expect(a.attachment).toMatchObject({ complete: false, teethWithRecession: 1, teethProbed: 2 });
    expect(a.caseDefinition).toBe('needsCal'); // only one tooth is known to meet it
    const d2 = chart({ '16': { pd: [3, 5, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 5, 3, 3, 3, 3], recB: 0 }, '25': { pd: [3, 3, 3, 3, 3, 3] } });
    const b = assessPerio(d2, ['16', '26', '25']);
    expect(b.caseDefinition).toBe('met');
    expect(b.stage.state).toBe('atLeast');
    expect(b.stage.text.en).toBe('At least Stage II (recession entered on 2 of 3 teeth, so more loss may be missing)');
    expect(b.chips.some((c) => /Stage/.test(c.text))).toBe(false);
  });

  it('complexity: a pocket of 6 mm or a furcation of degree II lifts the stage to at least III; mobility never sets Stage IV', () => {
    expect(stageOf(two({ inter: 3, rec: 0, mid: 6 })).stage).toBe(3);
    expect(stageOf(two({ inter: 3, rec: 0, fur: 2 })).stage).toBe(3);
    expect(stageOf(two({ inter: 3, rec: 0, fur: 1 })).stage).toBe(2); // degree I is not a stage III factor
    const mob = assessPerio(two({ inter: 3, rec: 0, mob: 3 }), teeth);
    expect(mob.stage.stage).toBe(2);
    expect(mob.stage.factors.map((f) => f.key)).toEqual(['mobility']);
    expect(mob.stage.factors[0].text.en).toContain('Stage IV complexity factor');
    expect(JSON.stringify(mob.chips)).not.toContain('Stage IV');
  });

  it('never stages a mouth that does not meet the definition, and says so when recession shows it', () => {
    const none = assessPerio(chart({ '16': { pd: [2, 2, 2, 2, 2, 2] } }), ['16']);
    expect(none.stage.state).toBe('notApplicable');
    expect(none.stage.text.en).toBe('');
  });
});

describe('grade: never derived, only suggested from the modifiers, and only for a staged case', () => {
  const met = (extra: Record<string, unknown> = {}) =>
    chart({ '16': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 } }, extra);
  const teeth = ['16', '26'];

  it('without a modifier it says the grade needs progression evidence', () => {
    const a = assessPerio(met(), teeth);
    expect(a.grade.modifier).toBeUndefined();
    expect(a.grade.text.en).toBe('Grade: needs progression evidence (not derived from this chart)');
    expect(a.chips.some((c) => /^Grade/.test(c.text))).toBe(false);
  });

  it('smoking under 10 a day or controlled diabetes → B; 10 or more a day or HbA1c 7 or more → C; the higher wins', () => {
    for (const [extra, grade] of [
      [{ smoking: 'light' }, 'B'],
      [{ diabetes: 'controlled' }, 'B'],
      [{ smoking: 'heavy' }, 'C'],
      [{ diabetes: 'uncontrolled' }, 'C'],
      [{ smoking: 'light', diabetes: 'uncontrolled' }, 'C'],
      [{ smoking: 'none', diabetes: 'none' }, undefined],
    ] as const) {
      const a = assessPerio(met(extra), teeth);
      expect(a.grade.modifier, JSON.stringify(extra)).toBe(grade);
      expect(a.chips.some((c) => c.text === `Grade ${grade}`)).toBe(grade !== undefined);
    }
    expect(assessPerio(met({ smoking: 'heavy' }), teeth).grade.text.en).toBe('Suggestion: risk modifiers point to at least Grade C (smoking 10 or more a day (Grade C modifier)). The grade itself comes from progression evidence');
  });

  it('no grade suggestion when the case is not staged, but the risk factor chips still are offered', () => {
    const d = chart({ '16': { pd: [2, 2, 2, 2, 2, 2] } }, { smoking: 'heavy', diabetes: 'controlled' });
    const a = assessPerio(d, ['16']);
    expect(a.grade.modifier).toBeUndefined();
    expect(a.chips.map((c) => c.text)).toEqual(expect.arrayContaining(['Smoking', 'Diabetes']));
    expect(a.chips.some((c) => /^Grade/.test(c.text))).toBe(false);
  });
});

describe('suggestions land in the real perio problem list, plan and findings', () => {
  const perio = getSpecialty('perio');
  const rich = chart(
    {
      '16': { pd: [3, 7, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 1, fur: 2, mob: 2 },
      '26': { pd: [3, 5, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 0 },
      '36': { pd: [3, 4, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 0 },
    },
    { smoking: 'heavy', diabetes: 'uncontrolled' },
  );
  const teeth = ['16', '26', '36'];

  it('every chip has a place: problem columns and plan rows exist in the perio specialty, findings always do', () => {
    const c = blankCase(perio);
    const s = perioSuggestions(rich, teeth, 'perio');
    expect(s.length).toBeGreaterThan(10);
    // "target: text" → where it goes (the same words can be a problem chip and a finding)
    const where = Object.fromEntries(s.map((x) => [`${x.target}: ${x.text}`, x.target === 'findings' ? 'findings' : placementOf(c, perio, x)?.where]));
    expect(where).toMatchObject({
      'problem: Bleeding on probing': 'Clinical findings',
      'problem: Deep pockets (>5mm)': 'Clinical findings',
      'problem: Gingival recession': 'Clinical findings',
      'problem: Furcation involvement': 'Clinical findings',
      'problem: Tooth mobility': 'Clinical findings',
      'problem: Smoking': 'Risk factors',
      'problem: Diabetes': 'Risk factors',
      'problem: Stage III': 'Diagnosis',
      'problem: Grade C': 'Diagnosis',
      'plan: Generalized Stage III': 'Diagnosis',
      'plan: SRP full mouth': 'Non-surgical therapy',
      'findings: Generalized bleeding on probing': 'findings',
      'findings: Grade II mobility': 'findings',
      'findings: Furcation involvement': 'findings',
      'findings: Gingival recession': 'findings',
    });
    expect(s.filter((x) => x.target !== 'findings').filter((x) => !placementOf(c, perio, x)).map((x) => x.text)).toEqual([]);
    expect(s.some((x) => /Stage IV|Stage I$/.test(x.text))).toBe(false);
  });

  it('the stage chip text matches the specialty’s own presets', () => {
    const presets = perio.problem[0].presets;
    for (const n of [1, 2, 3] as const) {
      const d = chart({ '16': { pd: [2, 4, 2, 2, 2, 2], recB: 0, recL: 0 }, '26': { pd: [2, 4, 2, 2, 2, 2], recB: 0, recL: 0 } });
      const t = (d.teeth['16'].pd = [n === 1 ? 2 : n === 2 ? 3 : 5, 4, 2, 2, 2, 2]);
      d.teeth['26'].pd = [...t];
      const text = perioSuggestions(d, ['16', '26']).find((s) => /Stage/.test(s.text) && s.hint[0] === 'Diagnosis' && s.target === 'problem')!.text;
      expect(presets, text).toContain(text);
    }
  });

  it('is de-duplicated and empty for an empty chart', () => {
    const s = perioSuggestions(rich, teeth);
    expect(new Set(s.map((x) => x.id)).size).toBe(s.length);
    expect(perioSuggestions(chart({}), all28)).toEqual([]);
  });

  it('offers the gingivitis chip for a bleeding mouth without pockets, and SRP by quadrant for a few pockets', () => {
    const g = chart({ '16': { pd: flat(2) as number[], bop: [0, 1, 2, 3] }, '15': { pd: flat(2) as number[] } });
    expect(perioSuggestions(g, ['16', '15']).map((x) => x.text)).toEqual(['Bleeding on probing', 'Generalized bleeding on probing', 'Plaque-induced gingivitis']);
    const few = chart({ '16': { pd: [2, 4, 2, 2, 2, 2] }, ...Object.fromEntries(['15', '14', '13', '12'].map((t) => [t, { pd: flat(2) as number[] }])) });
    expect(perioSuggestions(few, ['16', '15', '14', '13', '12']).map((x) => x.text)).toEqual(['SRP by quadrant']);
  });
});

describe('the picture of an arch', () => {
  const d = chart({
    '16': { pd: [3, 4, 6, 2, 5, 3], bop: [0, 2], recB: 1, mob: 2, fur: 1, plaque: true },
    '26': { pd: [3, 3, 3, 3, 3, 3] },
    '36': { pd: [3, 3, 3, 7, 3, 3] },
  });
  const upper = perioArchSvg(d, all28.filter((t) => t !== '17'), 'upper', 'en');

  it('is a clean SVG with a white page, a size, no external reference and no broken numbers', () => {
    expect(upper.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(upper.svg).toContain('<rect width="');
    expect(upper.svg).not.toMatch(/NaN|undefined|Infinity|href=|url\(/);
    expect(upper.w).toBeGreaterThan(upper.h);
    expect(upper.h).toBeGreaterThan(100);
  });

  it('draws amber from 4 mm, red from 6 mm, nothing below, and a dot per bleeding site', () => {
    const fills = (svg: string) => [...svg.matchAll(/<rect x="[\d.]+" y="[\d.]+" width="16" height="18" rx="2" fill="(#[0-9A-F]+)"/g)].map((m) => m[1]);
    const f = fills(upper.svg);
    expect(f.filter((c) => c === '#F4C04E')).toHaveLength(2); // 4 and 5
    expect(f.filter((c) => c === '#C81E1E')).toHaveLength(1); // 6
    expect([...upper.svg.matchAll(/<circle cx="[\d.]+" cy="[\d.]+" r="3" fill="#C81E1E"\/>/g)]).toHaveLength(2);
  });

  it('writes every probing depth, the recession, and the mobility / furcation / plaque badges', () => {
    const texts = [...upper.svg.matchAll(/>([^<]+)<\/text>/g)].map((m) => m[1]);
    expect(texts).toEqual(expect.arrayContaining(['4', '6', '5', 'R 1', 'M2 FI P']));
    expect(upper.svg).toContain('4–5 mm');
  });

  it('shows missing teeth hatched and the lower arch lingual above buccal; the upper stays out of the lower’s way', () => {
    const lower = perioArchSvg(d, all28.filter((t) => t !== '37'), 'lower', 'en');
    expect(lower.svg).toContain('stroke-dasharray="3 3"'); // 37 is hatched
    expect(lower.svg).toContain('Lower arch (lingual above, buccal below)');
    expect(upper.svg).toContain('Upper arch (buccal above, palatal below)');
  });

  it('numbers the teeth in the chart’s system and speaks Arabic', () => {
    expect(perioArchSvg(d, all28, 'upper', 'en', 'Universal').svg).toContain('>3<');
    const ar = perioArchSvg(d, all28, 'upper', 'ar');
    expect(ar.svg).toContain('نزف عند الجس');
    expect(ar.svg).toContain('القوس العلوي');
  });

  it('includes third molars only when they are on the chart', () => {
    const count = (svg: string) => (svg.match(/font-weight="700" fill="#16191F">\d\d</g) ?? []).length + (svg.match(/font-weight="700" fill="#5C6879">\d\d</g) ?? []).length;
    expect(count(perioArchSvg(d, all28, 'upper', 'en').svg)).toBe(14);
    expect(count(perioArchSvg(d, chartTeeth(parsePerioChart({ thirdMolars: true }), new Set()), 'upper', 'en').svg)).toBe(16);
  });
});

describe('rows for slides and the web page', () => {
  const c = blankCase(getSpecialty('perio'));
  c.widgets = { teeth: { teeth: { '18': { status: ['missing'] }, '36': { status: ['implant'] } }, system: 'Universal' } };
  const raw = {
    teeth: { '16': { pd: [3, 4, 7, 2, 3, 3], bop: [1, 2], mob: 2, fur: 2, recB: 0, recL: 0 }, '26': { pd: [3, 5, 3, 3, 3, 3], bop: [1], recB: 0, recL: 0 }, '46': { pd: flat(2), plaque: true } },
    smoking: 'heavy',
  };

  it('reads the tooth chart for absent teeth and its numbering system', () => {
    const ctx = perioContext(raw, c);
    expect(ctx.teeth).not.toContain('36');
    expect(ctx.teeth).toHaveLength(27);
    expect(ctx.system).toBe('Universal');
    expect(perioContext({ system: 'Palmer' }, c).system).toBe('Palmer');
    expect(perioContext(raw).system).toBe('FDI');
  });

  it('summarises with the pocket and bleeding rows flagged, the deepest site named, and the numbering of the chart', () => {
    const { data, teeth, system } = perioContext(raw, c);
    const rows = summaryRows(data, teeth, system);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.sites.value.en).toBe('18');
    expect(byKey.bop.value.en).toBe('17% (3 of 18 sites)');
    expect(byKey.bop.flag).toBe(true);
    expect(byKey.deepest.value.en).toBe('3 DB · 7 mm'); // tooth 16 in Universal numbering is 3
    expect(byKey.deepest.flag).toBe(true);
    expect(byKey.mobility.value.en).toBe('3: 2');
    expect(byKey.furcation.value.en).toBe('3: II');
    expect(byKey.plaque.value.en).toBe('1');
    expect(byKey.stage.value.en).toBe('At least Stage III (recession entered on 2 of 3 teeth, so more loss may be missing)');
    expect(byKey['factor.pd6'].value.en).toContain('Pockets of 6 mm or more');
    expect(byKey.case.value.en).toBe(PERIO_WORDS.caseDefinitionMet.en);
    expect(byKey.grade.value.en).toContain('at least Grade C'); // smoking 10 or more a day, and the case meets the definition
  });

  it('builds a two-column table, in Arabic when asked, and nothing for an empty chart', () => {
    const { data, teeth, system } = perioContext(raw, c);
    const t = summaryTable(summaryRows(data, teeth, system), 'en');
    expect(t.head).toEqual(['Measure', 'Reading']);
    expect(t.rows[0]).toEqual(['Teeth charted', { text: '27 (3 probed)', flag: false }]);
    expect(summaryTable(summaryRows(data, teeth, system), 'ar').head[0]).toBe('القياس');
    expect(summaryRows(parsePerioChart({}), all28, 'FDI')).toEqual([]);
  });

  it('gives one row set per arch and a picture for each arch that has readings', () => {
    const { data, teeth, system } = perioContext(raw, c);
    expect(archRows(data, teeth, 'upper', system).map((r) => r.key)).toEqual(['bop', 'sites4', 'deepest']);
    expect(Object.keys(perioImages(raw, 'en', c))).toEqual(['perioChart:upper', 'perioChart:lower']);
    expect(Object.keys(perioImages({ teeth: { '16': { pd: [3] } } }, 'en', c))).toEqual(['perioChart:upper']);
    expect(perioImages(undefined, 'en', c)).toEqual({});
    expect(PERIO_WORDS.title.en).toBe('Periodontal chart');
  });
});

describe('periodontitis case definition: the interdental arm and the neighbours rule', () => {
  const rows = (...fdis: string[]) => Object.fromEntries(fdis.map((f) => [f, { pd: [3, 2, 3, 3, 2, 3], recB: 0, recL: 0 }]));
  const interdentalOnly = (fdis: string[]) => assessPerio(chart(rows(...fdis)), fdis);

  it('interdental loss at two teeth that are NOT neighbours is a case, with no pocket deeper than 3 mm', () => {
    const a = interdentalOnly(['16', '26']);
    expect(a.caseDefinition).toBe('met');
    expect(a.attachment.interdentalTeeth).toEqual(['16', '26']);
    expect(interdentalOnly(['14', '16']).caseDefinition).toBe('met'); // a tooth between them
  });

  it('two neighbouring teeth share one interdental site: not a case on their own (11 and 21 stand next to each other across the midline)', () => {
    expect(interdentalOnly(['14', '15']).caseDefinition).not.toBe('met');
    expect(interdentalOnly(['11', '21']).caseDefinition).not.toBe('met');
    expect(interdentalOnly(['14', '15']).stage.state).toBe('notApplicable');
    // three teeth in a row: 14 and 16 are not neighbours
    expect(interdentalOnly(['14', '15', '16']).caseDefinition).toBe('met');
  });

  it('the neighbours rule helper', () => {
    expect(hasNonAdjacent(['14', '15'], 2)).toBe(false);
    expect(hasNonAdjacent(['14', '15', '17'], 2)).toBe(true);
    expect(hasNonAdjacent(['14', '24'], 2)).toBe(true); // the two upper premolars of different sides
    expect(hasNonAdjacent(['18', '48'], 2)).toBe(true); // upper and lower rows never touch in this order
    expect(hasNonAdjacent([], 2)).toBe(false);
  });

  it('loss under the detectable minimum does not count, and neither does a margin above the CEJ', () => {
    const none = assessPerio(chart({ '16': { pd: [2, 2, 2, 2, 2, 2], recB: -2, recL: -2 }, '26': { pd: [2, 2, 2, 2, 2, 2], recB: -1, recL: -1 } }), ['16', '26']);
    expect(none.attachment.maxCal).toBe(1);
    expect(none.attachment.interdentalTeeth).toEqual(['26']);
    expect(none.caseDefinition).toBe('none');
  });

  it('the wording names both arms (English and Arabic)', () => {
    expect(PERIO_WORDS.caseDefinitionMet.en).toContain('2 or more non-adjacent teeth');
    expect(PERIO_WORDS.caseDefinitionMet.en).toContain('3 mm or more');
    expect(PERIO_WORDS.caseDefinitionMet.ar).toContain('متباعدين');
    expect(PERIO_WORDS.noCaseDefinition.en).toContain('non-adjacent');
    expect(PERIO_WORDS.noCaseDefinition.ar).toContain('متباعدين');
  });
});

describe('periodontitis stage: a healthy margin is not attachment loss, and bone loss stands in for missing margins', () => {
  const sulcus = (rec?: number, extra: Record<string, unknown> = {}) =>
    chart(
      {
        '16': { pd: [3, 4, 3, 3, 3, 3], ...(rec !== undefined ? { recB: rec, recL: rec } : {}) },
        '26': { pd: [3, 4, 3, 3, 3, 3], ...(rec !== undefined ? { recB: rec, recL: rec } : {}) },
      },
      extra,
    );
  const t2 = ['16', '26'];

  it('a margin above the CEJ stops a 3 mm sulcus becoming Stage II', () => {
    const asCej = assessPerio(sulcus(0), t2);
    expect(asCej.stage).toMatchObject({ state: 'derived', stage: 2, basis: 'cal' }); // margin truly at the CEJ: 3 mm of loss
    const covered = assessPerio(sulcus(-2), t2);
    expect(covered.attachment.maxCal).toBe(1);
    expect(covered.stage).toMatchObject({ state: 'derived', stage: 1, basis: 'cal' });
    const fullyCovered = assessPerio(sulcus(-3), t2);
    expect(fullyCovered.attachment.maxCal).toBe(0);
    expect(fullyCovered.caseDefinition).toBe('notMet');
    expect(fullyCovered.stage.state).toBe('notApplicable');
  });

  it('with no margin positions the stage comes from the radiographic bone loss: under 15 = I, 15 to 33 = II, above 33 = III', () => {
    for (const [bone, n] of [[0, 1], [14, 1], [15, 2], [33, 2], [34, 3], [60, 3]] as const) {
      const a = assessPerio(sulcus(undefined, { boneLossPct: bone }), t2);
      expect(a.attachment.complete, `${bone}%`).toBe(false);
      expect(a.stage, `${bone}%`).toMatchObject({ state: 'derived', stage: n, basis: 'rbl' });
    }
    const a = assessPerio(sulcus(undefined, { boneLossPct: 20 }), t2);
    expect(a.stage.text.en).toContain('radiographic bone loss 20%');
    expect(a.chips.map((c) => c.text)).toContain('Stage II');
  });

  it('pocket depth alone never gives a stage, and the text says what is needed', () => {
    const a = assessPerio(sulcus(undefined), t2);
    expect(a.stage.state).toBe('needsData');
    expect(a.stage.stage).toBeUndefined();
    expect(a.stage.text.en).toContain('radiographic bone loss');
    expect(a.chips.some((c) => /Stage/.test(c.text))).toBe(false);
    const withComplexity = assessPerio(chart({ '16': { pd: [3, 7, 3, 3, 3, 3], fur: 3 }, '26': { pd: [3, 6, 3, 3, 3, 3] } }), t2);
    expect(withComplexity.stage.state).toBe('needsData');
  });

  it('bone loss only stands in: complete margin positions win, and a different bone-loss stage is mentioned for the dentist to check', () => {
    const a = assessPerio(sulcus(0, { boneLossPct: 10 }), t2);
    expect(a.stage).toMatchObject({ stage: 2, basis: 'cal' });
    expect(a.stage.text.en).toContain('radiographic bone loss 10% points to Stage I');
    const same = assessPerio(sulcus(0, { boneLossPct: 20 }), t2);
    expect(same.stage.text.en).not.toContain('points to');
  });

  it('partial margins plus bone loss: the higher of the two, and complexity factors still lift to III', () => {
    const partial = chart({ '16': { pd: [5, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3] } }, { boneLossPct: 10 });
    const a = assessPerio(partial, t2);
    expect(a.attachment.complete).toBe(false);
    expect(a.stage).toMatchObject({ state: 'derived', stage: 3, basis: 'rbl' }); // CAL 5 on the known tooth already says III
    expect(a.stage.text.en).toContain('already points to Stage III');
    const lifted = assessPerio(chart({ '16': { pd: [3, 7, 3, 3, 3, 3] }, '26': { pd: [3, 6, 3, 3, 3, 3] } }, { boneLossPct: 12 }), t2);
    expect(lifted.stage).toMatchObject({ stage: 3, basis: 'rbl' });
  });

  it('old charts (recession 0 and above, no bone loss) are read as before', () => {
    const old = parsePerioChart({ teeth: { '16': { pd: [3, 4, 3, 3, 3, 3], recB: 0, recL: 0 }, '26': { pd: [3, 4, 3, 3, 3, 3], recB: 1, recL: 1 } } });
    expect(old.teeth['16'].recB).toBe(0);
    expect(assessPerio(old, t2).stage).toMatchObject({ state: 'derived', stage: 2, basis: 'cal' });
  });

  it('negative margins are stored, kept to the range the chart accepts, and edits round and clamp', () => {
    const d = parsePerioChart({ teeth: { '16': { pd: [3, 3, 3, 3, 3, 3], recB: -2, recL: -11 } } });
    expect(d.teeth['16'].recB).toBe(-2);
    expect(d.teeth['16'].recL).toBeUndefined();
    expect(setRecession(chart({}), '16', 'buccal', -4).teeth['16'].recB).toBe(-4);
    expect(setRecession(chart({}), '16', 'buccal', -99).teeth['16'].recB).toBe(-PERIO_NORMS.maxCoronal);
    expect(summarizePerio(setRecession(chart({}), '16', 'buccal', -2), ['16']).recessionTeeth).toBe(0); // above the CEJ is not recession
  });
});
