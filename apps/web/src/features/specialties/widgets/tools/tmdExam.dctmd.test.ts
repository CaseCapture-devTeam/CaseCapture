import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, toTable } from '../schema';
import { chipProblems, chipTexts, expectBothLanguages } from './chipsKit.testkit';
import { TMD_SCHEMA, clickPattern, painHistory, proposeArthralgia, proposeDisc, proposeDjd, proposeHeadache, proposeMuscle, proposeSubluxation, tool } from './tmdExam.tool';

/** The history that every pain diagnosis needs. */
const PAIN = { painLocation: ['jaw'], painModified: 'yes' } as const;
const suggested = (data: Record<string, unknown>, key: string) => interpret(TMD_SCHEMA, data).fields[key].proposal?.suggested?.value;
const pageOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('tmd'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};

describe('DC/TMD history items and the pain proposals', () => {
  it('every pain diagnosis needs pain in the jaw, temple or ear region that changes with jaw use', () => {
    expect(painHistory({})).toBe(false);
    expect(painHistory({ painLocation: ['jaw'] })).toBe(false);
    expect(painHistory({ painModified: 'yes' })).toBe(false);
    expect(painHistory({ painLocation: ['jaw'], painModified: 'no' })).toBe(false);
    expect(painHistory({ ...PAIN })).toBe(true);
    // nothing is proposed without the history, even with familiar pain on palpation
    expect(proposeMuscle({ muscleFamiliar: ['masseterR'] }, 'R')).toBeUndefined();
    expect(proposeArthralgia({ jointFamiliar: ['tmjR'] }, 'R')).toBeUndefined();
  });

  it('myalgia types follow the 5-second palpation: local, spreading inside the muscle, referred outside it', () => {
    const base = { ...PAIN, muscleFamiliar: ['masseterR'] };
    expect(proposeMuscle(base, 'R')?.value).toBe('localMyalgia');
    expect(proposeMuscle({ ...base, muscleSpread: ['masseterR'] }, 'R')?.value).toBe('myofascialPain');
    expect(proposeMuscle({ ...base, muscleReferral: ['masseterR'] }, 'R')?.value).toBe('myofascialReferral');
    expect(proposeMuscle({ ...base, muscleSpread: ['masseterR'], muscleReferral: ['masseterR'] }, 'R')?.value).toBe('myofascialReferral');
    // spreading in a muscle that has no familiar pain does not count
    expect(proposeMuscle({ ...base, muscleSpread: ['temporalisR'] }, 'R')?.value).toBe('localMyalgia');
    // the other side is judged on its own
    expect(proposeMuscle(base, 'L')).toBeUndefined();
    expect(proposeMuscle({ ...PAIN, muscleFamiliar: ['temporalisL'] }, 'L')?.value).toBe('localMyalgia');
  });

  it('familiar pain on opening only gives myalgia without a type; unfamiliar pain gives nothing', () => {
    expect(proposeMuscle({ ...PAIN, familiarOnMove: ['temporalisL'] }, 'L')?.value).toBe('myalgia');
    expect(proposeMuscle({ ...PAIN, familiarOnMove: ['tmjL'] }, 'L')).toBeUndefined();
    expect(proposeMuscle({ ...PAIN, musclePain: ['masseterR'] }, 'R')).toBeUndefined();
  });

  it('arthralgia: familiar pain in the joint of that side on lateral pole palpation or on movement', () => {
    expect(proposeArthralgia({ ...PAIN, jointFamiliar: ['tmjR'] }, 'R')?.value).toBe('arthralgia');
    expect(proposeArthralgia({ ...PAIN, familiarOnMove: ['tmjL'] }, 'L')?.value).toBe('arthralgia');
    expect(proposeArthralgia({ ...PAIN, jointFamiliar: ['tmjR'] }, 'L')).toBeUndefined();
    expect(proposeArthralgia({ ...PAIN, jointPain: ['tmjR'] }, 'R')).toBeUndefined();
  });

  it('headache attributed to TMD needs the temple headache history, familiar headache, and a pain-related TMD', () => {
    const base = { headache: 'temporal', headacheModified: 'yes', headacheFamiliar: ['temporalisR'] };
    expect(proposeHeadache(base)).toBeUndefined(); // no myalgia or arthralgia yet
    expect(proposeHeadache({ ...base, ...PAIN, muscleFamiliar: ['masseterL'] })?.value).toBe('headache');
    expect(proposeHeadache({ ...base, ...PAIN, jointFamiliar: ['tmjR'] })?.value).toBe('headache');
    expect(proposeHeadache({ ...base, headache: 'other', ...PAIN, jointFamiliar: ['tmjR'] })).toBeUndefined();
    expect(proposeHeadache({ ...base, headacheModified: 'no', ...PAIN, jointFamiliar: ['tmjR'] })).toBeUndefined();
    expect(proposeHeadache({ ...base, headacheFamiliar: [], ...PAIN, jointFamiliar: ['tmjR'] })).toBeUndefined();
  });
});

describe('DC/TMD joint proposals', () => {
  it('the click pattern is opening AND closing, or opening or closing plus lateral or protrusive', () => {
    expect(clickPattern(['open'])).toBe(false);
    expect(clickPattern(['close'])).toBe(false);
    expect(clickPattern(['lateral', 'protrusive'])).toBe(false);
    expect(clickPattern(['open', 'close'])).toBe(true);
    expect(clickPattern(['open', 'lateral'])).toBe(true);
    expect(clickPattern(['close', 'protrusive'])).toBe(true);
    expect(clickPattern([])).toBe(false);
  });

  it('disc displacement with reduction: noise history, the click pattern, and no persistent lock; with brief locking it has intermittent locking', () => {
    const base = { noiseHistory: 'yes', clickMovesR: ['open', 'close'] };
    expect(proposeDisc(base, 'R')?.value).toBe('ddr');
    expect(proposeDisc(base, 'L')).toBeUndefined();
    expect(proposeDisc({ ...base, noiseHistory: 'no' }, 'R')).toBeUndefined();
    expect(proposeDisc({ ...base, clickMovesR: ['open'] }, 'R')).toBeUndefined();
    expect(proposeDisc({ ...base, lockClosed: 'intermittent' }, 'R')?.value).toBe('ddrIl');
    expect(proposeDisc({ ...base, lockClosed: 'none' }, 'R')?.value).toBe('ddr');
  });

  it('a persistent lock (the DC/TMD says it “precludes” disc displacement with reduction) rules out “with reduction”; the opening decides “with” or “without” limited opening, at 40 mm', () => {
    const base = { noiseHistory: 'yes', clickMovesR: ['open', 'close'], lockClosed: 'persistent', lockSide: 'right' };
    expect(proposeDisc({ ...base, assisted: 39 }, 'R')?.value).toBe('ddwoLimited');
    expect(proposeDisc({ ...base, assisted: 39.9 }, 'R')?.value).toBe('ddwoLimited');
    expect(proposeDisc({ ...base, assisted: 40 }, 'R')?.value).toBe('ddwoNoLimit');
    expect(proposeDisc({ ...base, assisted: 45 }, 'R')?.value).toBe('ddwoNoLimit');
    // the side of the lock decides which joint; “both” gives both
    expect(proposeDisc({ ...base, assisted: 30 }, 'L')).toBeUndefined();
    expect(proposeDisc({ ...base, assisted: 30, lockSide: 'both' }, 'L')?.value).toBe('ddwoLimited');
    // no opening measured, or no side: nothing is guessed
    expect(proposeDisc({ ...base }, 'R')).toBeUndefined();
    expect(proposeDisc({ ...base, assisted: 30, lockSide: undefined }, 'R')).toBeUndefined();
  });

  it('degenerative joint disease needs noise in the history and crepitus on examination; subluxation needs only the open-lock history', () => {
    expect(proposeDjd({ noiseHistory: 'yes', soundR: 'crepitus' }, 'R')?.value).toBe('djd');
    expect(proposeDjd({ noiseHistory: 'yes', soundL: 'both' }, 'L')?.value).toBe('djd');
    expect(proposeDjd({ noiseHistory: 'yes', soundR: 'click' }, 'R')).toBeUndefined();
    expect(proposeDjd({ noiseHistory: 'no', soundR: 'crepitus' }, 'R')).toBeUndefined();
    expect(proposeDjd({ noiseHistory: 'yes', soundR: 'crepitus' }, 'L')).toBeUndefined();
    expect(proposeDjd({ noiseHistory: 'yes', soundR: 'crepitus' }, 'R')?.reason.en).toContain('screening result only');
    expect(proposeSubluxation({ lockOpen: 'yes' })?.value).toBe('subluxation');
    expect(proposeSubluxation({ lockOpen: 'no' })).toBeUndefined();
    expect(proposeSubluxation({})).toBeUndefined();
  });
});

describe('the proposals through the engine: suggested, never stored by themselves', () => {
  const data = { ...PAIN, muscleFamiliar: ['masseterR'], muscleReferral: ['masseterR'], jointFamiliar: ['tmjL'], noiseHistory: 'yes', clickMovesL: ['open', 'lateral'] };

  it('shows the suggestion for the right fields, with a reason in both languages', () => {
    expect(suggested(data, 'dxMuscleR')).toBe('myofascialReferral');
    expect(suggested(data, 'dxMuscleL')).toBeUndefined();
    expect(suggested(data, 'dxArthralgiaL')).toBe('arthralgia');
    expect(suggested(data, 'dxDiscL')).toBe('ddr');
    expect(suggested(data, 'dxDiscR')).toBeUndefined();
    const r = interpret(TMD_SCHEMA, data).fields.dxMuscleR.proposal!.suggested!;
    expect(r.reason.en).toContain('right masseter or temporalis');
    expect(r.reason.ar).toMatch(/[؀-ۿ]/);
    // the reading has no value and no chip until the dentist chooses
    expect(interpret(TMD_SCHEMA, data).fields.dxMuscleR.filled).toBe(false);
    expect(chipTexts(TMD_SCHEMA, { ...data }, 'tmd')).not.toContain('problem: Myofascial pain with referral');
  });

  it('what the dentist chooses is stored with how it came about, and only that gives chips and a slide line', () => {
    const accepted = { ...data, dxMuscleR: { value: 'myofascialReferral', decision: 'accepted', suggested: 'myofascialReferral' } };
    const r = interpret(TMD_SCHEMA, accepted).fields.dxMuscleR;
    expect(r).toMatchObject({ filled: true, value: 'myofascialReferral', proposal: { decision: 'accepted', differs: false } });
    expect(chipTexts(TMD_SCHEMA, accepted, 'tmd')).toContain('problem: Myofascial pain with referral');
    expect(chipTexts(TMD_SCHEMA, accepted, 'tmd')).toContain('plan: Myofascial pain with referral');
    const overridden = { ...data, dxMuscleR: { value: 'localMyalgia', decision: 'overridden', suggested: 'myofascialReferral' } };
    expect(interpret(TMD_SCHEMA, overridden).fields.dxMuscleR.proposal).toMatchObject({ decision: 'overridden', differs: true });
    const slide = JSON.stringify(toTable(TMD_SCHEMA, overridden, 'en').rows);
    expect(slide).toContain('Muscle pain diagnosis (DC/TMD), right');
    expect(slide).toContain('Local myalgia');
    expect(slide).not.toContain('Myofascial pain with referral');
    // “no diagnosis” can be chosen too
    const none = { ...data, dxMuscleR: { value: 'none', decision: 'overridden', suggested: 'myofascialReferral' } };
    const noneChips = chipTexts(TMD_SCHEMA, none, 'tmd');
    expect(noneChips).not.toContain('problem: Myofascial pain with referral');
    // (the older “consistent with” impressions still offer their own chips from the examination alone)
    expect(noneChips).toEqual(['problem: Myalgia', 'plan: Myalgia', 'problem: Arthralgia', 'plan: Arthralgia']);
  });

  it('a choice whose input changed afterwards is shown as different from the new suggestion', () => {
    const stale = { ...data, dxMuscleR: { value: 'localMyalgia', decision: 'accepted', suggested: 'localMyalgia' } };
    expect(interpret(TMD_SCHEMA, stale).fields.dxMuscleR.proposal).toMatchObject({ decision: 'accepted', differs: true });
  });
});

describe('additive: saved cases and the examination keys read exactly as before', () => {
  it('an old case (before the DC/TMD history existed) parses to the same values and has no proposals', () => {
    const old = { formatVersion: 1, maxOpening: 32, assisted: 36, pattern: 'defR', soundR: 'click', muscleFamiliar: ['masseterR'], pain: 6, parafunction: ['bruxism'], headache: 'temporal' };
    const parsed = parseWidgetData(TMD_SCHEMA, old);
    for (const [k, v] of Object.entries(old)) expect(parsed[k], k).toEqual(v);
    expect(parsed._flagged).toBeUndefined();
    const reading = interpret(TMD_SCHEMA, old);
    expect(reading.notes.map((n) => n.key)).toEqual(['myalgia', 'limited']);
    expect(reading.fields.dxMuscleR.proposal?.suggested).toBeUndefined();
  });

  it('keys this version does not know survive a load and save', () => {
    const parsed = parseWidgetData(TMD_SCHEMA, { futureKey: { a: 1 }, maxOpening: 40 });
    expect(parsed.futureKey).toEqual({ a: 1 });
  });

  it('values a field cannot use are kept, never lost', () => {
    const parsed = parseWidgetData(TMD_SCHEMA, { lockClosed: 'sometimes', clickMovesR: ['open', 'sideways'] });
    expect(parsed.lockClosed).toBeUndefined();
    expect(parsed._flagged).toMatchObject({ lockClosed: 'sometimes', clickMovesR: ['sideways'] });
    expect(parsed.clickMovesR).toEqual(['open']);
  });
});

describe('the jaw joint slides', () => {
  const full = {
    maxOpening: 32, assisted: 36, pattern: 'defR', soundR: 'click', soundL: 'crepitus', pain: 6, headache: 'temporal', parafunction: ['bruxism'],
    ...PAIN, headacheModified: 'yes', noiseHistory: 'yes', lockClosed: 'intermittent', lockOpen: 'no',
    clickMovesR: ['open', 'close'], muscleFamiliar: ['masseterR'], muscleSpread: ['masseterR'], jointFamiliar: ['tmjL'], familiarOnMove: ['temporalisL'], headacheFamiliar: ['temporalisL'],
    suppPain: ['lateralPterygoidR', 'temporalisTendonL'],
    dxMuscleR: { value: 'myofascialPain', decision: 'accepted', suggested: 'myofascialPain' },
    dxArthralgiaL: { value: 'arthralgia', decision: 'chosen' },
    dxDiscR: { value: 'ddrIl', decision: 'accepted', suggested: 'ddrIl' },
  };

  it('a short record stays on one page; a long one is split into readable pages (never one tiny table)', () => {
    expect(pageOf({ maxOpening: 32, assisted: 36, pattern: 'defR', soundR: 'click', muscleFamiliar: ['masseterR'], pain: 6, parafunction: ['bruxism'] })).toHaveLength(1);
    const pages = pageOf(full);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.table.rows.length).toBeLessThanOrEqual(16);
    expect(pages.map((p) => p.suffix).every(Boolean)).toBe(true);
    // every filled field is on exactly one page
    const text = JSON.stringify(pages.map((p) => p.table.rows));
    for (const needle of ['Maximum unassisted opening', 'Pain on palpation: extra sites', 'Muscle pain diagnosis (DC/TMD), right', 'Disc displacement diagnosis (DC/TMD), right']) expect(text, needle).toContain(needle);
    // the “consistent with” impressions are on the last page
    expect(JSON.stringify(pages.at(-1)!.table.rows)).toContain('Consistent with');
  });

  it('is complete in Arabic and prints the supplemental sites', () => {
    expectBothLanguages(TMD_SCHEMA, full);
    const ar = JSON.stringify(pageOf(full, 'ar').map((p) => p.table.rows));
    expect(ar).toContain('منطقة الجناحية الوحشية، اليمين');
    expect(JSON.stringify(pageOf(full).map((p) => p.table.rows))).toContain('Lateral pterygoid area, right');
  });

  it('every chip a proposal gives has a place in the TMD specialty and is one of its presets', () => {
    const everything = {
      ...full,
      dxMuscleL: { value: 'localMyalgia', decision: 'chosen' }, dxDiscL: { value: 'ddwoLimited', decision: 'chosen' }, dxDjdL: { value: 'djd', decision: 'chosen' },
      dxSubluxation: { value: 'subluxation', decision: 'chosen' }, dxHeadache: { value: 'headache', decision: 'chosen' },
    };
    expect(chipProblems(TMD_SCHEMA, everything, 'tmd')).toEqual([]);
    for (const dx of ['myalgia', 'localMyalgia', 'myofascialPain', 'myofascialReferral']) expect(chipProblems(TMD_SCHEMA, { dxMuscleR: { value: dx, decision: 'chosen' } }, 'tmd'), dx).toEqual([]);
    for (const dx of ['ddr', 'ddrIl', 'ddwoLimited', 'ddwoNoLimit']) expect(chipProblems(TMD_SCHEMA, { dxDiscR: { value: dx, decision: 'chosen' } }, 'tmd'), dx).toEqual([]);
  });

  it('the specialties that list the tool: TMD and, for the baseline joint exam, sleep', () => {
    expect(getSpecialty('tmd').widgets).toContain('tmdExam');
    expect(getSpecialty('sleep').widgets).toEqual(['sleepScreen', 'tmdExam']);
  });

  it('in the sleep specialty a TMD diagnosis never lands in the plan’s Diagnosis row (that row holds the apnoea diagnosis)', () => {
    const data = { ...PAIN, muscleFamiliar: ['masseterR'], jointFamiliar: ['tmjL'], dxMuscleR: { value: 'localMyalgia', decision: 'chosen' } };
    expect(chipTexts(TMD_SCHEMA, data, 'tmd').filter((c) => c.startsWith('plan:'))).toEqual(expect.arrayContaining(['plan: Myalgia', 'plan: Arthralgia', 'plan: Local myalgia']));
    expect(chipTexts(TMD_SCHEMA, data, 'sleep').filter((c) => c.startsWith('plan:'))).toEqual([]);
  });
});
