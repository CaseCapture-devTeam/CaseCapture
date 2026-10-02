import { packCreateSchema, planCreateSchema, planPatchSchema, packPatchSchema, type AdminPackDto, type AdminPlanDto, type LicenceFormat, type PackCreateInput, type PlanCreateInput } from '@casecapture/shared';

/** The plan / pack editing forms as plain values (strings the person typed, money in piasters) and the checks behind them. */

export interface PlanForm {
  code: string;
  nameEn: string;
  nameAr: string;
  descEn: string;
  descAr: string;
  priceMonthly: number | null;
  /** Does the plan have a yearly option? Off by default. */
  offerYearly: boolean;
  priceYearly: number | null;
  unlimited: boolean;
  cases: string;
  formats: LicenceFormat[];
  watermark: boolean;
  branding: boolean;
  driveBackup: boolean;
  templates: boolean;
  prioritySupport: boolean;
  maxDevices: string;
  popular: boolean;
}

export const emptyPlanForm = (): PlanForm => ({
  code: '',
  nameEn: '',
  nameAr: '',
  descEn: '',
  descAr: '',
  priceMonthly: null,
  offerYearly: false,
  priceYearly: null,
  unlimited: false,
  cases: '30',
  formats: ['pptx', 'pdf'],
  watermark: false,
  branding: true,
  driveBackup: false,
  templates: false,
  prioritySupport: false,
  maxDevices: '2',
  popular: false,
});

export function planToForm(p: AdminPlanDto): PlanForm {
  return {
    code: p.code,
    nameEn: p.name.en,
    nameAr: p.name.ar,
    descEn: p.description.en,
    descAr: p.description.ar,
    priceMonthly: p.priceMonthly,
    offerYearly: p.priceYearly !== null,
    priceYearly: p.priceYearly,
    unlimited: p.casesPerMonth === null,
    cases: p.casesPerMonth === null ? '30' : String(p.casesPerMonth),
    formats: [...p.features.formats],
    watermark: p.features.watermark,
    branding: p.features.branding,
    driveBackup: p.features.driveBackup,
    templates: p.features.templates,
    prioritySupport: p.features.prioritySupport,
    maxDevices: String(p.features.maxDevices),
    popular: p.badge === 'popular',
  };
}

const num = (s: string): number => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

/** The request body for a plan. Fields that are not filled in become `NaN`/`null` so the shared schema flags them. */
export function planFormToInput(f: PlanForm): PlanCreateInput {
  return {
    code: f.code.trim(),
    nameEn: f.nameEn,
    nameAr: f.nameAr,
    descEn: f.descEn,
    descAr: f.descAr,
    priceMonthly: f.priceMonthly ?? Number.NaN,
    // No yearly option unless the switch is on (then a price is required).
    priceYearly: f.offerYearly ? (f.priceYearly ?? Number.NaN) : null,
    casesPerMonth: f.unlimited ? null : num(f.cases),
    features: {
      formats: f.formats,
      watermark: f.watermark,
      branding: f.branding,
      driveBackup: f.driveBackup,
      templates: f.templates,
      maxDevices: num(f.maxDevices),
      prioritySupport: f.prioritySupport,
    },
    badge: f.popular ? 'popular' : null,
  };
}

type Issue = { path: readonly PropertyKey[]; message: string };
const toFieldMap = (issues: readonly Issue[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const path = i.path.map(String).join('.');
    if (!(path in out)) out[path] = i.message;
  }
  return out;
};

/** {field path → error code} for a plan form; empty when it is fine to save. `creating` also checks the code. */
export function validatePlanForm(f: PlanForm, creating: boolean): Record<string, string> {
  const input = planFormToInput(f);
  if (creating) {
    const r = planCreateSchema.safeParse(input);
    return r.success ? {} : toFieldMap(r.error.issues);
  }
  const { code: _code, ...rest } = input;
  void _code;
  const r = planPatchSchema.safeParse(rest);
  return r.success ? {} : toFieldMap(r.error.issues);
}

export interface PackForm {
  code: string;
  nameEn: string;
  nameAr: string;
  cases: string;
  price: number | null;
}
export const emptyPackForm = (): PackForm => ({ code: '', nameEn: '', nameAr: '', cases: '10', price: null });
export const packToForm = (p: AdminPackDto): PackForm => ({ code: p.code, nameEn: p.name.en, nameAr: p.name.ar, cases: String(p.cases), price: p.price });
export const packFormToInput = (f: PackForm): PackCreateInput => ({ code: f.code.trim(), nameEn: f.nameEn, nameAr: f.nameAr, cases: num(f.cases), price: f.price ?? Number.NaN });

export function validatePackForm(f: PackForm, creating: boolean): Record<string, string> {
  const input = packFormToInput(f);
  if (creating) {
    const r = packCreateSchema.safeParse(input);
    return r.success ? {} : toFieldMap(r.error.issues);
  }
  const { code: _code, ...rest } = input;
  void _code;
  const r = packPatchSchema.safeParse(rest);
  return r.success ? {} : toFieldMap(r.error.issues);
}

/** Move one code up (-1) or down (+1) in an ordered list. Returns the same order when it cannot move. */
export function moveCode(codes: readonly string[], code: string, dir: -1 | 1): string[] {
  const i = codes.indexOf(code);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= codes.length) return [...codes];
  const next = [...codes];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** "17% cheaper per year" - how much a yearly payment saves against twelve monthly ones (0 when it saves nothing). */
export function yearlySaving(monthly: number | null, yearly: number | null): number {
  if (!monthly || !yearly || monthly <= 0) return 0;
  const twelve = monthly * 12;
  return yearly >= twelve ? 0 : Math.round((1 - yearly / twelve) * 100);
}
