/**
 * What the periodontal chart can honestly say about stage, extent and grade (2017 World Workshop classification,
 * Tonetti, Greenwell & Kornman 2018). Every threshold is in `norms.perio.ts`.
 *
 * The rules, in short:
 *  - Case definition (EFP/AAP 2018): interdental attachment loss at 2 or more NON-ADJACENT teeth, OR buccal/oral loss of 3 mm or more with a
 *    pocket deeper than 3 mm at 2 or more teeth.
 *  - Stage needs REAL attachment loss or radiographic bone loss; probing depth alone never gives a stage. Attachment loss is probing depth +
 *    the gingival margin position the dentist entered (0 = at the CEJ, a minus sign = above it), never below 0.
 *    Margin positions on both sides of every probed tooth → the stage follows the greatest interdental loss (bone loss is only a cross-check).
 *    Otherwise the radiographic bone loss % (Tonetti 2018: "if CAL is not available, RBL should be used") gives the stage.
 *    Neither → "Stage: needs interdental attachment loss or radiographic bone loss" (complexity factors are listed, no stage is chosen).
 *    Only some margins entered and no bone loss → "at least Stage X" as text, never as a chip.
 *  - Grade is only ever PROPOSED (`grade.ts`: bone loss ÷ age, raised by smoking and HbA1c); the dentist confirms it and only that choice is stored and printed.
 *    Until then the older text suggestion from the modifiers is shown, and only once the case is staged.
 *  - Extent counts teeth with a pocket of 4 mm or more (a proxy for "teeth involved", said so in the wording).
 */
import { both, suggestionId, type L10n, type ReadContext, type Sug, type Suggested } from '../schema';
import { MODIFIER_WORDS, PERIO_CHIPS, PERIO_MODIFIERS, PERIO_NORMS, PERIO_TEXT, PERIO_WORDS } from '../norms.perio';
import { isInterdental, SITES, sideOfSite, type PerioChartData } from './model';
import { ARCH_ORDER } from '../teeth/numbering';
import { pct, summarizePerio, type PerioSummary } from './summary';
import { proposeExtent, proposeGrade, type ExtentReading, type GradeReading } from './grade';

const NO_TEXT: L10n = { en: '', ar: '' };

export type GingivalPattern = 'none' | 'health' | 'gingivitisLocalized' | 'gingivitisGeneralized' | 'pockets';
export type CaseDefinition = 'none' | 'needsCal' | 'met' | 'notMet';
export type StageState = 'notApplicable' | 'needsData' | 'atLeast' | 'derived';
/** What a stage rests on: the interdental attachment loss entered, or the radiographic bone loss. */
export type StageBasis = 'cal' | 'rbl';

export interface Factor {
  key: 'pd6' | 'furcation' | 'mobility' | 'toothLoss';
  text: L10n;
  teeth: string[];
}

export interface PerioAssessment {
  gingival: GingivalPattern;
  /** Pockets of 4 mm or more as a share of probed teeth; null when there are none. */
  extent: { kind: 'localized' | 'generalized'; teeth: number; of: number; pct: number } | null;
  attachment: {
    teethProbed: number;
    teethWithRecession: number;
    /** Recession (0 or more) entered on BOTH sides of every probed tooth. */
    complete: boolean;
    /** Greatest estimated interdental attachment loss (mm) among sites that have a margin position entered. */
    maxCal: number | null;
    /** Teeth with a detectable interdental attachment loss (the case definition needs two of them that are not neighbours). */
    interdentalTeeth: string[];
  };
  caseDefinition: CaseDefinition;
  stage: { state: StageState; stage?: 1 | 2 | 3; basis?: StageBasis; factors: Factor[]; text: L10n };
  grade: { modifier?: 'B' | 'C'; reasons: L10n[]; text: L10n };
  /** The grade proposal (bone loss ÷ age, raised by the modifiers) and the extent proposal: the dentist confirms both. */
  gradeProposal: GradeReading;
  extentProposal: ExtentReading;
  /** Chips this chart suggests (problem list, plan, key findings). Stage and grade chips follow the rules above. */
  chips: Sug[];
}

/** Two teeth are neighbours when they stand next to each other in the arch (the chart's own order, across the midline too). */
const ARCH_ROWS: readonly (readonly string[])[] = [ARCH_ORDER.permanent.upper, ARCH_ORDER.permanent.lower];
function areAdjacent(a: string, b: string): boolean {
  return ARCH_ROWS.some((row) => {
    const i = row.indexOf(a);
    const j = row.indexOf(b);
    return i >= 0 && j >= 0 && Math.abs(i - j) === 1;
  });
}
/** Are there `need` teeth in the set, none a neighbour of another one counted? (Two is the case definition: a loss shared by two neighbours is one interdental site.) */
export function hasNonAdjacent(teeth: readonly string[], need: number): boolean {
  const pick: string[] = [];
  const walk = (from: number): boolean => {
    if (pick.length >= need) return true;
    for (let i = from; i < teeth.length; i++) {
      if (pick.some((p) => areAdjacent(p, teeth[i]))) continue;
      pick.push(teeth[i]);
      if (walk(i + 1)) return true;
      pick.pop();
    }
    return false;
  };
  return walk(0);
}

export function assessPerio(data: PerioChartData, teeth: readonly string[], summary: PerioSummary = summarizePerio(data, teeth), ctx?: ReadContext): PerioAssessment {
  const N = PERIO_NORMS;
  const probed = teeth.filter((t) => data.teeth[t]?.pd.some((v) => v !== null));

  /* gingival pattern */
  let gingival: GingivalPattern = 'none';
  if (summary.sitesProbed > 0) {
    if (summary.sites4 > 0) gingival = 'pockets';
    else if ((summary.bopPct ?? 0) < N.bop.healthyBelowPct) gingival = 'health';
    else if ((summary.bopPct ?? 0) > N.bop.generalizedAbovePct) gingival = 'gingivitisGeneralized';
    else gingival = 'gingivitisLocalized';
  }

  /* extent of pockets */
  const extentPct = pct(summary.teethPocket4.length, summary.teethProbed);
  const extent =
    summary.teethPocket4.length > 0 && extentPct !== null
      ? { kind: (extentPct >= N.extentGeneralizedFromPct ? 'generalized' : 'localized') as 'localized' | 'generalized', teeth: summary.teethPocket4.length, of: summary.teethProbed, pct: extentPct }
      : null;

  /* attachment loss: probing depth + the recession entered for that side */
  let teethWithRecession = 0;
  let maxCal: number | null = null;
  const midTeeth = new Set<string>();
  const interTeeth = new Set<string>();
  for (const fdi of probed) {
    const t = data.teeth[fdi];
    if (t.recB !== undefined || t.recL !== undefined) teethWithRecession++;
    for (const s of SITES) {
      const pd = t.pd[s];
      const rec = sideOfSite(s) === 'buccal' ? t.recB : t.recL;
      if (pd === null || rec === undefined) continue;
      const cal = Math.max(0, pd + rec); // a margin above the CEJ (negative) takes loss off; attachment loss is never negative
      if (isInterdental(s)) {
        if (maxCal === null || cal > maxCal) maxCal = cal;
        if (cal >= N.caseDefinition.interdentalCalMin) interTeeth.add(fdi);
      } else if (pd >= N.caseDefinition.pd && cal >= N.caseDefinition.cal) midTeeth.add(fdi);
    }
  }
  const complete = probed.length > 0 && probed.every((t) => data.teeth[t].recB !== undefined && data.teeth[t].recL !== undefined);

  /* the periodontitis case definition: interdental loss at non-adjacent teeth, or buccal / oral loss with pockets */
  let caseDefinition: CaseDefinition;
  if (midTeeth.size >= N.caseDefinition.teeth || hasNonAdjacent([...interTeeth], N.caseDefinition.interdentalTeeth)) caseDefinition = 'met';
  else if (summary.teethPocket4.length < N.caseDefinition.teeth) caseDefinition = 'none';
  else caseDefinition = complete ? 'notMet' : 'needsCal';

  /* complexity factors (found in the data whatever the stage) */
  const factors: Factor[] = [];
  if (summary.sites6 > 0) factors.push({ key: 'pd6', text: PERIO_TEXT.factorPd6(summary.sites6), teeth: summary.teethPocket6 });
  const fur = summary.furcation.filter((f) => f.degree >= N.complexity.stage3Furcation).map((f) => f.tooth);
  if (fur.length) factors.push({ key: 'furcation', text: PERIO_TEXT.factorFurcation(fur), teeth: fur });
  const mob = summary.mobility.filter((m) => m.grade >= N.complexity.stage4Mobility).map((m) => m.tooth);
  if (mob.length) factors.push({ key: 'mobility', text: PERIO_TEXT.factorMobility(mob), teeth: mob });
  const lost = data.teethLost ?? 0;
  if (lost >= N.toothLoss.stage3From) factors.push({ key: 'toothLoss', text: PERIO_TEXT.factorToothLoss(lost), teeth: [] });
  const lifts3 = factors.some((f) => f.key === 'pd6' || f.key === 'furcation' || f.key === 'toothLoss');

  /* stage: interdental CAL when margin positions are entered, else radiographic bone loss; never from probing depth alone */
  let stage: PerioAssessment['stage'];
  const calStage: 1 | 2 | 3 | null = maxCal === null ? null : maxCal >= N.stageByCal.III ? 3 : maxCal >= N.stageByCal.II ? 2 : maxCal >= 1 ? 1 : null;
  const bone = data.boneLossPct;
  const rblStage: 1 | 2 | 3 | null = bone === undefined ? null : bone > N.stageByBoneLoss.III ? 3 : bone >= N.stageByBoneLoss.II ? 2 : 1;
  const stageable = caseDefinition === 'met' || caseDefinition === 'needsCal';
  const lift = (n: 1 | 2 | 3) => Math.max(n, lifts3 ? 3 : 1) as 1 | 2 | 3;
  if (stageable && calStage !== null && complete) {
    const n = lift(calStage);
    let text = PERIO_TEXT.stageDerived(n, maxCal!);
    if (rblStage !== null && rblStage !== calStage) {
      const check = PERIO_TEXT.stageBoneCheck(rblStage, bone!);
      text = both(`${text.en}; ${check.en}`, `${text.ar}؛ ${check.ar}`);
    }
    stage = { state: 'derived', stage: n, basis: 'cal', factors, text };
  } else if (stageable && rblStage !== null) {
    const n = lift(Math.max(rblStage, calStage ?? 1) as 1 | 2 | 3);
    stage = { state: 'derived', stage: n, basis: 'rbl', factors, text: PERIO_TEXT.stageByBone(n, bone!, calStage !== null && calStage > rblStage ? calStage : undefined) };
  } else if (caseDefinition === 'met' && calStage !== null) {
    const n = lift(calStage);
    stage = { state: 'atLeast', stage: n, factors, text: PERIO_TEXT.stageAtLeast(n, teethWithRecession, probed.length) };
  } else if (caseDefinition === 'met' || caseDefinition === 'needsCal') {
    stage = { state: 'needsData', factors, text: PERIO_WORDS.stageNeedsData };
  } else {
    stage = { state: 'notApplicable', factors, text: caseDefinition === 'notMet' ? PERIO_WORDS.noCaseDefinition : NO_TEXT };
  }

  /* grade: only the modifiers, and only for a case that meets the definition */
  const reasons: L10n[] = [];
  const grades: ('B' | 'C')[] = [];
  const smoke = PERIO_MODIFIERS.smoking.find((m) => m.value === data.smoking)?.grade;
  const diab = PERIO_MODIFIERS.diabetes.find((m) => m.value === data.diabetes)?.grade;
  if (smoke) {
    grades.push(smoke);
    reasons.push(smoke === 'C' ? MODIFIER_WORDS.smokingHeavy : MODIFIER_WORDS.smokingLight);
  }
  if (diab) {
    grades.push(diab);
    reasons.push(diab === 'C' ? MODIFIER_WORDS.diabetesUncontrolled : MODIFIER_WORDS.diabetesControlled);
  }
  const modifier: 'B' | 'C' | undefined = caseDefinition === 'met' && grades.length ? (grades.includes('C') ? 'C' : 'B') : undefined;
  const grade = { modifier, reasons: modifier ? reasons : [], text: modifier ? PERIO_TEXT.gradeModifier(modifier, reasons) : PERIO_WORDS.gradeNeedsData };
  const gradeProposal = proposeGrade(data, ctx);
  const extentProposal = proposeExtent(summary);

  /* chips */
  const chips: Sug[] = [];
  if ((summary.bopPct ?? 0) >= N.bop.healthyBelowPct) chips.push(PERIO_CHIPS.bop);
  if ((summary.bopPct ?? 0) > N.bop.generalizedAbovePct) chips.push(PERIO_CHIPS.findBop);
  if (summary.sites6 > 0) {
    chips.push(PERIO_CHIPS.deep);
    chips.push((pct(summary.teethPocket6.length, summary.teethProbed) ?? 0) >= N.extentGeneralizedFromPct ? PERIO_CHIPS.findDeepGeneralized : PERIO_CHIPS.findDeepLocalized);
  }
  if (summary.recessionTeeth > 0) chips.push(PERIO_CHIPS.recession, PERIO_CHIPS.findRecession);
  if (summary.furcation.length) chips.push(PERIO_CHIPS.furcation, PERIO_CHIPS.findFurcation);
  if (summary.mobility.length) chips.push(PERIO_CHIPS.mobility);
  if (summary.mobility.some((m) => m.grade >= 2)) chips.push(PERIO_CHIPS.findMobility);
  if (gingival === 'gingivitisLocalized' || gingival === 'gingivitisGeneralized') chips.push(PERIO_CHIPS.gingivitis);
  if (data.smoking === 'light' || data.smoking === 'heavy') chips.push(PERIO_CHIPS.smoking);
  if (data.diabetes === 'controlled' || data.diabetes === 'uncontrolled') chips.push(PERIO_CHIPS.diabetes);
  // The extent the dentist confirmed stands in for the chart's own count (a molar / incisor pattern has no plan wording of its own).
  const planExtent = data.extentPattern ? (data.extentPattern.value === 'localized' ? 'Localized' : data.extentPattern.value === 'generalized' ? 'Generalized' : null) : extent ? (extent.kind === 'generalized' ? 'Generalized' : 'Localized') : null;
  if (stage.state === 'derived' && stage.stage) {
    chips.push(PERIO_CHIPS.stage(stage.stage));
    if (planExtent) chips.push(PERIO_CHIPS.planStage(planExtent, stage.stage));
  }
  // A grade the dentist confirmed gives its chip; until then only the modifier-based one (for a staged case) is offered.
  if (data.grade) chips.push(PERIO_CHIPS.grade(data.grade.value as 'A' | 'B' | 'C'));
  else if (modifier) chips.push(PERIO_CHIPS.grade(modifier));
  if (extent) chips.push(extent.kind === 'generalized' ? PERIO_CHIPS.srpFull : PERIO_CHIPS.srpQuad);

  return { gingival, extent, attachment: { teethProbed: probed.length, teethWithRecession, complete, maxCal, interdentalTeeth: [...interTeeth] }, caseDefinition, stage, grade, gradeProposal, extentProposal, chips };
}


/** The chips as the Clinical step's suggestion strip wants them (de-duplicated). */
export function perioSuggestions(data: PerioChartData, teeth: readonly string[], specialty?: string, ctx?: ReadContext): Suggested[] {
  const out = new Map<string, Suggested>();
  for (const s of assessPerio(data, teeth, undefined, ctx).chips) {
    if (specialty && s.specialties && !s.specialties.includes(specialty)) continue;
    const id = suggestionId(s);
    if (!out.has(id)) out.set(id, { id, target: s.target, hint: s.hint === undefined ? [] : typeof s.hint === 'string' ? [s.hint] : [...s.hint], text: s.text, flag: !!s.flag, from: ['perio'] });
  }
  return [...out.values()];
}

