/**
 * Grade and extent of periodontitis as PROPOSALS (the dentist confirms; the stored value is always theirs).
 * Grade follows Tonetti, Greenwell & Kornman 2018 (J Periodontol 89 Suppl 1:S159–S172, Table 5): the indirect evidence
 * "% radiographic bone loss at the worst tooth ÷ age" (Grade A below 0.25, Grade B from 0.25 to 1.0, Grade C above 1.0), raised by
 * the two risk modifiers: smoking (under 10 a day = B, 10 or more = C) and diabetes (HbA1c under 7.0% = B, 7.0% or more = C).
 * Smoking and diabetes are read from the case's Medical risk record through typed inputs; the chart's own optional selectors
 * (which know the number of cigarettes) win when they are set. Every threshold lives in `norms.perio.ts`.
 */
import { both, round, type L10n, type ReadContext } from '../schema';
import { resolveInputs, type InputRefs } from '../inputs';
import { EXTENT_OPTIONS, GRADE_OPTIONS, PERIO_NORMS } from '../norms.perio';
import type { PerioChartData } from './model';
import type { PerioSummary } from './summary';
import { pct } from './summary';

export type Grade = 'A' | 'B' | 'C';

/** What the chart asks of the Medical risk record of the same case. Both are optional: without them only the chart's own entries count. */
export const PERIO_INPUTS: InputRefs = {
  conditions: { tool: 'medicalRisk', key: 'conditions', type: 'multi', optional: true, label: both('Medical risk: key conditions', 'المخاطر الطبية: الحالات الرئيسية') },
  hba1c: { tool: 'medicalRisk', key: 'hba1c', type: 'number', optional: true, label: both('Medical risk: HbA1c', 'المخاطر الطبية: HbA1c') },
};

const RANK: Record<Grade, number> = { A: 0, B: 1, C: 2 };
const higher = (a: Grade, b: Grade): Grade => (RANK[b] > RANK[a] ? b : a);

export interface Modifier {
  grade: 'B' | 'C';
  reason: L10n;
}

export interface GradeReading {
  /** Bone loss ÷ age, two decimals; undefined without both. */
  ratio?: number;
  /** The grade the ratio alone points to. */
  base?: Grade;
  modifiers: Modifier[];
  /** The proposal: the higher of the ratio's grade and the modifiers'. Needs bone loss and age. */
  suggested?: { value: Grade; reason: L10n };
  /** What would make a suggestion possible. */
  missing: L10n[];
}

const L = (en: string, ar: string): L10n => both(en, ar);

/** Smoking and diabetes modifiers: the chart's own entry first, else the case's Medical risk record. */
export function gradeModifiers(data: Pick<PerioChartData, 'smoking' | 'diabetes'>, ctx?: ReadContext): Modifier[] {
  const med = resolveInputs(PERIO_INPUTS, () => undefined, () => undefined, ctx).values;
  const conditions = Array.isArray(med.conditions) ? (med.conditions as string[]) : [];
  const hba1c = typeof med.hba1c === 'number' ? med.hba1c : undefined;
  const out: Modifier[] = [];
  const L10 = PERIO_NORMS.modifierLines;

  if (data.smoking === 'heavy') out.push({ grade: 'C', reason: L('smoking 10 or more a day', 'التدخين 10 فأكثر يوميًا') });
  else if (data.smoking === 'light') out.push({ grade: 'B', reason: L('smoking under 10 a day', 'التدخين أقل من 10 يوميًا') });
  else if (data.smoking === undefined && conditions.includes('smoking')) {
    out.push({ grade: 'B', reason: L(`smoker in the Medical risk record (cigarettes a day not recorded: Grade C if ${L10.cigarettes} or more)`, `مدخن في سجل المخاطر الطبية (عدد السجائر غير مسجل: Grade C إن كان ${L10.cigarettes} فأكثر)`) });
  }

  if (data.diabetes === 'uncontrolled') out.push({ grade: 'C', reason: L(`diabetes with HbA1c ${L10.hba1c.toFixed(1)}% or more`, `سكري مع HbA1c ${L10.hba1c.toFixed(1)}% فأكثر`) });
  else if (data.diabetes === 'controlled') out.push({ grade: 'B', reason: L(`diabetes with HbA1c under ${L10.hba1c.toFixed(1)}%`, `سكري مع HbA1c أقل من ${L10.hba1c.toFixed(1)}%`) });
  else if (data.diabetes === undefined && conditions.includes('diabetes')) {
    if (hba1c === undefined) out.push({ grade: 'B', reason: L(`diabetes in the Medical risk record (HbA1c not recorded: Grade C if ${L10.hba1c.toFixed(1)}% or more)`, `سكري في سجل المخاطر الطبية (HbA1c غير مسجل: Grade C إن كان ${L10.hba1c.toFixed(1)}% فأكثر)`) });
    else if (hba1c >= L10.hba1c) out.push({ grade: 'C', reason: L(`diabetes, HbA1c ${hba1c}% in the Medical risk record`, `سكري، HbA1c ${hba1c}% في سجل المخاطر الطبية`) });
    else out.push({ grade: 'B', reason: L(`diabetes, HbA1c ${hba1c}% in the Medical risk record`, `سكري، HbA1c ${hba1c}% في سجل المخاطر الطبية`) });
  }
  return out;
}

export function proposeGrade(data: Pick<PerioChartData, 'smoking' | 'diabetes' | 'boneLossPct'>, ctx?: ReadContext): GradeReading {
  const age = ctx?.patient?.ageYears;
  const bone = data.boneLossPct;
  const modifiers = gradeModifiers(data, ctx);
  const missing: L10n[] = [];
  if (bone === undefined) missing.push(L('Radiographic bone loss (% of root length)', 'فقد العظم الشعاعي (% من طول الجذر)'));
  if (age === undefined || age <= 0) missing.push(L('Patient age (on the case)', 'عمر المريض (في الحالة)'));
  if (bone === undefined || age === undefined || age <= 0) return { modifiers, missing };

  const ratio = round(bone / age, 2);
  const R = PERIO_NORMS.gradeRatio;
  // Compared on the unrounded ratio, so 0.254 is never read as "0.25 or more" by rounding down the wrong way.
  const exact = bone / age;
  const base: Grade = exact < R.A ? 'A' : exact <= R.C ? 'B' : 'C';
  let value: Grade = base;
  for (const m of modifiers) value = higher(value, m.grade);
  const band = base === 'A' ? `below ${R.A}` : base === 'B' ? `${R.A} to ${R.C.toFixed(1)}` : `above ${R.C.toFixed(1)}`;
  const bandAr = base === 'A' ? `أقل من ${R.A}` : base === 'B' ? `${R.A} إلى ${R.C.toFixed(1)}` : `أكثر من ${R.C.toFixed(1)}`;
  const years = Math.round(age * 10) / 10;
  const raised = modifiers.filter((m) => RANK[m.grade] > RANK[base]);
  const reason = both(
    `bone loss ${bone}% ÷ age ${years} = ${ratio} (${band}: Grade ${base})${raised.length ? `; raised by ${raised.map((m) => m.reason.en).join(' and ')}` : ''}`,
    `فقد العظم ${bone}% ÷ العمر ${years} = ${ratio} (${bandAr}: Grade ${base})${raised.length ? `؛ ورُفعت بسبب ${raised.map((m) => m.reason.ar).join(' و')}` : ''}`,
  );
  return { ratio, base, modifiers, suggested: { value, reason }, missing };
}

/* ---------------------------------------------------------------- extent */

export type ExtentPattern = (typeof EXTENT_OPTIONS)[number]['value'];

export interface ExtentReading {
  suggested?: { value: ExtentPattern; reason: L10n };
  /** Teeth with a pocket of 4 mm or more and the teeth probed (the stand-in for "teeth involved"). */
  involved: number;
  of: number;
}

/**
 * Extent and distribution (Tonetti 2018): localized below 30% of the teeth involved, generalized from 30%, or a molar / incisor
 * pattern (only first molars and incisors involved, at least one of each). "Involved" is counted as a tooth with a pocket of 4 mm or
 * more, as the chart's other extent text does (a stand-in: strictly it means attachment loss).
 */
export function proposeExtent(s: PerioSummary): ExtentReading {
  const involvedTeeth = s.teethPocket4;
  const n = involvedTeeth.length;
  const of = s.teethProbed;
  if (n === 0 || of === 0) return { involved: n, of };
  const share = pct(n, of) ?? 0;
  const molars: readonly string[] = PERIO_NORMS.molarIncisor.molars;
  const incisors: readonly string[] = PERIO_NORMS.molarIncisor.incisors;
  const allowed = new Set<string>([...molars, ...incisors]);
  const hasMolar = involvedTeeth.some((t) => molars.includes(t));
  const hasIncisor = involvedTeeth.some((t) => incisors.includes(t));
  if (involvedTeeth.every((t) => allowed.has(t)) && hasMolar && hasIncisor) {
    return { involved: n, of, suggested: { value: 'molarIncisor', reason: both(`pockets of 4 mm or more on ${n} of ${of} probed teeth, only first molars and incisors`, `جيوب 4 مم أو أكثر في ${n} من ${of} أسنان مفحوصة، في الأرحاء الأولى والقواطع فقط`) } };
  }
  const gen = share >= PERIO_NORMS.extentGeneralizedFromPct;
  return {
    involved: n,
    of,
    suggested: {
      value: gen ? 'generalized' : 'localized',
      reason: both(`pockets of 4 mm or more on ${n} of ${of} probed teeth (${Math.round(share)}%, the line is ${PERIO_NORMS.extentGeneralizedFromPct}%)`, `جيوب 4 مم أو أكثر في ${n} من ${of} أسنان مفحوصة (${Math.round(share)}%، والحد ${PERIO_NORMS.extentGeneralizedFromPct}%)`),
    },
  };
}

export const gradeLabel = (v: string): L10n => GRADE_OPTIONS.find((o) => o.value === v)?.label ?? both(v);
export const extentLabel = (v: string): L10n => EXTENT_OPTIONS.find((o) => o.value === v)?.label ?? both(v);
