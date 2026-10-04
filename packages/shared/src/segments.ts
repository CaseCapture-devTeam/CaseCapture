import { z } from 'zod';
import { CLINIC_TYPES, GOVERNORATES, SPECIALTY_ID_RE } from './profile.js';
import { DEFAULT_SPECIALTY_ORDER } from './contentDefaults.js';
import { LEVEL_IDS } from './settings.js';
import { OPPORTUNITY_IDS, type OpportunityId } from './insights.js';

/**
 * SEGMENTS: saved groups of dentists the owner can message ("trial dentists who used every free case", "orthodontists in Cairo").
 *
 * A rule is a tiny tree of conditions over a WHITELIST of facts about a dentist (`SEGMENT_FIELDS`, the ONE table every part of the
 * system reads: validation here, the SQL compiler and the JavaScript matcher in apps/api, the rule builder in the console).
 * Privacy: only account, billing and anonymous-usage facts. Never anything about patients.
 *
 *   { all: [cond, cond, { any: [cond, cond] }] }      "all of these, and one of those"
 *
 * - `all` / `any` at the top, at most one level of nesting (a group holds conditions only), at most 12 conditions in total.
 * - A condition is { field, op, value }. Unknown fields or operators, or a value of the wrong type, are rejected (422).
 * - A fact that is unknown for a dentist (no governorate answered, no plan running...) never matches ANY condition on it
 *   ("not Cairo" does not include dentists who never said where they are).
 */

export const SEGMENT_FIELD_IDS = [
  'planState',
  'trialUsedUp',
  'hasPaid',
  'creditsLeft',
  'planEndsInDays',
  'casesLast30d',
  'exportedEver',
  'daysSinceFirstExport',
  'daysSinceActive',
  'daysSinceSignup',
  'specialty',
  'governorate',
  'clinicType',
  'invitedCount',
  'level',
  'marketingOptIn',
  'emailVerified',
] as const;
export type SegmentFieldId = (typeof SEGMENT_FIELD_IDS)[number];
export const isSegmentFieldId = (v: unknown): v is SegmentFieldId => typeof v === 'string' && (SEGMENT_FIELD_IDS as readonly string[]).includes(v);

export const PLAN_STATES = ['trial', 'plan', 'none'] as const;

export type SegmentFieldKind = 'enum' | 'bool' | 'number';
export type SegmentOp = 'eq' | 'neq' | 'in' | 'lt' | 'lte' | 'gt' | 'gte' | 'between';
export const SEGMENT_OPS: readonly SegmentOp[] = ['eq', 'neq', 'in', 'lt', 'lte', 'gt', 'gte', 'between'];

/** Operators each kind of field allows. */
export const OPS_BY_KIND: Record<SegmentFieldKind, readonly SegmentOp[]> = {
  enum: ['eq', 'neq', 'in'],
  bool: ['eq', 'neq', 'in'],
  number: ['lt', 'lte', 'gt', 'gte', 'between'],
};

export interface SegmentFieldDef {
  kind: SegmentFieldKind;
  /** Allowed values of an enum (a fixed list). Null for the specialty, whose ids the owner can extend (checked against SPECIALTY_ID_RE). */
  values: readonly string[] | null;
  /** Ids the rule builder offers for an open enum. */
  suggestions?: readonly string[];
  /** Largest number accepted (numbers are whole numbers from 0). */
  max?: number;
  unit?: 'cases' | 'days';
  label: { en: string; ar: string };
  /** One plain line on what the fact means (shown under the field in the builder). */
  help: { en: string; ar: string };
}

/** THE field table. Adding a fact = one row here + one row in apps/api/src/services/segmentSql.ts (the compiler's table is exhaustive over these ids). */
export const SEGMENT_FIELDS: Record<SegmentFieldId, SegmentFieldDef> = {
  planState: {
    kind: 'enum',
    values: PLAN_STATES,
    label: { en: 'Account stage', ar: 'مرحلة الحساب' },
    help: { en: 'Plan = a subscription is running. Trial = no plan and free cases left. None = no plan and no free cases left.', ar: 'خطة = اشتراك ساري. تجربة = بلا خطة وما زال لديه حالات مجانية. لا شيء = بلا خطة وبلا حالات مجانية.' },
  },
  trialUsedUp: {
    kind: 'bool',
    values: null,
    label: { en: 'Used every free case', ar: 'استخدم كل الحالات المجانية' },
    help: { en: 'The free trial cases are all used.', ar: 'نفدت الحالات المجانية.' },
  },
  hasPaid: {
    kind: 'bool',
    values: null,
    label: { en: 'Has paid', ar: 'دفع من قبل' },
    help: { en: 'At least one approved payment.', ar: 'لديه دفعة واحدة معتمدة على الأقل.' },
  },
  creditsLeft: {
    kind: 'number',
    values: null,
    max: 100_000,
    unit: 'cases',
    label: { en: 'Credits left', ar: 'الرصيد المتبقي' },
    help: { en: 'Whole cases the wallet pays for.', ar: 'عدد الحالات التي تغطيها المحفظة.' },
  },
  planEndsInDays: {
    kind: 'number',
    values: null,
    max: 3650,
    unit: 'days',
    label: { en: 'Plan ends in', ar: 'تنتهي الخطة خلال' },
    help: { en: 'Days until the last running or queued plan ends. Dentists without a plan never match.', ar: 'الأيام حتى تنتهي آخر خطة سارية أو مجدولة. من لا خطة له لا يطابق.' },
  },
  casesLast30d: {
    kind: 'number',
    values: null,
    max: 100_000,
    unit: 'cases',
    label: { en: 'Cases exported, last 30 days', ar: 'الحالات المصدّرة آخر 30 يومًا' },
    help: { en: 'Different cases exported in the last 30 days.', ar: 'عدد الحالات المختلفة المصدّرة آخر 30 يومًا.' },
  },
  exportedEver: {
    kind: 'bool',
    values: null,
    label: { en: 'Has exported a case', ar: 'صدّر حالة من قبل' },
    help: { en: 'Exported at least one case, ever.', ar: 'صدّر حالة واحدة على الأقل.' },
  },
  daysSinceFirstExport: {
    kind: 'number',
    values: null,
    max: 36_500,
    unit: 'days',
    label: { en: 'Days since first export', ar: 'أيام منذ أول تصدير' },
    help: { en: 'Whole days since the first case was exported. Dentists who never exported never match.', ar: 'الأيام منذ تصدير أول حالة. من لم يصدّر أبدًا لا يطابق.' },
  },
  daysSinceActive: {
    kind: 'number',
    values: null,
    max: 36_500,
    unit: 'days',
    label: { en: 'Days since last active', ar: 'أيام منذ آخر نشاط' },
    help: { en: 'Days since the last sign-in or sync (counted from sign-up when there was none).', ar: 'الأيام منذ آخر دخول أو مزامنة (من التسجيل إن لم يكن هناك نشاط).' },
  },
  daysSinceSignup: {
    kind: 'number',
    values: null,
    max: 36_500,
    unit: 'days',
    label: { en: 'Days since sign-up', ar: 'أيام منذ التسجيل' },
    help: { en: 'Account age in whole days.', ar: 'عمر الحساب بالأيام.' },
  },
  specialty: {
    kind: 'enum',
    values: null,
    suggestions: DEFAULT_SPECIALTY_ORDER,
    label: { en: 'Main specialty', ar: 'التخصص الرئيسي' },
    help: { en: 'The specialty the dentist chose for their practice.', ar: 'التخصص الذي اختاره الطبيب لعيادته.' },
  },
  governorate: {
    kind: 'enum',
    values: GOVERNORATES,
    label: { en: 'Governorate', ar: 'المحافظة' },
    help: { en: 'Where the practice is (optional answer).', ar: 'مكان العيادة (إجابة اختيارية).' },
  },
  clinicType: {
    kind: 'enum',
    values: CLINIC_TYPES,
    label: { en: 'Clinic type', ar: 'نوع العيادة' },
    help: { en: 'Private clinic, centre, hospital... (optional answer).', ar: 'عيادة خاصة، مركز، مستشفى... (إجابة اختيارية).' },
  },
  invitedCount: {
    kind: 'number',
    values: null,
    max: 100_000,
    label: { en: 'Colleagues invited', ar: 'زملاء تمت دعوتهم' },
    help: { en: 'How many accounts signed up with this dentist\'s invite code.', ar: 'عدد الحسابات التي سجلت بكود دعوته.' },
  },
  level: {
    kind: 'enum',
    values: LEVEL_IDS,
    label: { en: 'Loyalty level', ar: 'مستوى الولاء' },
    help: {
      en: 'One of your loyalty levels (up to five: bronze, silver, gold, platinum, diamond). Dentists never match while levels are switched off.',
      ar: 'أحد مستويات الولاء لديك (حتى خمسة: برونزي، فضي، ذهبي، بلاتيني، ماسي). لا يطابق أحد عند إيقاف المستويات.',
    },
  },
  marketingOptIn: {
    kind: 'bool',
    values: null,
    label: { en: 'Accepts marketing messages', ar: 'يقبل الرسائل التسويقية' },
    help: { en: 'The dentist did not opt out of marketing.', ar: 'لم يرفض الطبيب الرسائل التسويقية.' },
  },
  emailVerified: {
    kind: 'bool',
    values: null,
    label: { en: 'Email verified', ar: 'البريد موثّق' },
    help: { en: 'The dentist confirmed their email address.', ar: 'أكّد الطبيب بريده الإلكتروني.' },
  },
};

export type SegmentScalar = string | number | boolean;
export type SegmentValue = SegmentScalar | SegmentScalar[];

export interface SegmentCondition {
  field: SegmentFieldId;
  op: SegmentOp;
  value: SegmentValue;
}
export type SegmentGroup = { all: SegmentCondition[] } | { any: SegmentCondition[] };
export type SegmentNode = SegmentCondition | SegmentGroup;
export type SegmentRule = { all: SegmentNode[] } | { any: SegmentNode[] };

export const MAX_SEGMENT_CONDITIONS = 12;
export const MAX_IN_VALUES = 30;
/** Most values in one rule altogether (a list counts each entry, a range counts two): they all become bound SQL parameters. */
export const MAX_RULE_VALUES = 40;

/** What is known about one dentist, as the matcher needs it (null = unknown). Built from the same SQL row Insights uses. */
export type SegmentFacts = {
  planState: (typeof PLAN_STATES)[number];
  trialUsedUp: boolean;
  hasPaid: boolean;
  creditsLeft: number;
  planEndsInDays: number | null;
  casesLast30d: number;
  exportedEver: boolean;
  daysSinceFirstExport: number | null;
  daysSinceActive: number;
  daysSinceSignup: number;
  specialty: string | null;
  governorate: string | null;
  clinicType: string | null;
  invitedCount: number;
  level: string | null;
  marketingOptIn: boolean;
  emailVerified: boolean;
};

// ---------------------------------------------------------------- validation

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function scalarProblem(def: SegmentFieldDef, v: unknown): string | null {
  if (def.kind === 'bool') return typeof v === 'boolean' ? null : 'value_invalid';
  if (def.kind === 'enum') {
    if (typeof v !== 'string') return 'value_invalid';
    if (def.values) return def.values.includes(v) ? null : 'value_invalid';
    return SPECIALTY_ID_RE.test(v) ? null : 'value_invalid';
  }
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= (def.max ?? 1_000_000) ? null : 'value_invalid';
}

/** The problem with one condition as a short code, or null when it is fine. Pure: used by the schema, the builder and the tests. */
export function conditionProblem(raw: unknown): string | null {
  if (!isObject(raw)) return 'condition_invalid';
  const keys = Object.keys(raw);
  if (keys.length !== 3 || !keys.includes('field') || !keys.includes('op') || !keys.includes('value')) return 'condition_invalid';
  if (!isSegmentFieldId(raw.field)) return 'field_invalid';
  const def = SEGMENT_FIELDS[raw.field];
  if (typeof raw.op !== 'string' || !(OPS_BY_KIND[def.kind] as readonly string[]).includes(raw.op)) return 'op_invalid';
  const value = raw.value;
  if (raw.op === 'in') {
    if (!Array.isArray(value) || value.length < 1 || value.length > MAX_IN_VALUES) return 'value_invalid';
    if (new Set(value).size !== value.length) return 'value_invalid';
    return value.every((x) => scalarProblem(def, x) === null) ? null : 'value_invalid';
  }
  if (raw.op === 'between') {
    if (!Array.isArray(value) || value.length !== 2) return 'value_invalid';
    if (scalarProblem(def, value[0]) !== null || scalarProblem(def, value[1]) !== null) return 'value_invalid';
    return (value[0] as number) <= (value[1] as number) ? null : 'value_invalid';
  }
  return scalarProblem(def, value);
}

export interface RuleIssue {
  path: (string | number)[];
  code: string;
}

/** Every problem in a rule (empty = valid). Unknown keys, unknown fields/operators, wrong value types, too many conditions, too deep. */
export function ruleIssues(raw: unknown): RuleIssue[] {
  const issues: RuleIssue[] = [];
  if (!isObject(raw)) return [{ path: [], code: 'rule_invalid' }];
  const keys = Object.keys(raw);
  if (keys.length !== 1 || (keys[0] !== 'all' && keys[0] !== 'any')) return [{ path: [], code: 'rule_invalid' }];
  const key = keys[0] as 'all' | 'any';
  const list = raw[key];
  if (!Array.isArray(list) || list.length < 1) return [{ path: [key], code: 'rule_empty' }];
  if (list.length > MAX_SEGMENT_CONDITIONS) return [{ path: [key], code: 'rule_too_long' }];

  let leaves = 0;
  let values = 0;
  const countValues = (cond: unknown) => {
    const c = cond as { op?: unknown; value?: unknown };
    values += c.op === 'in' && Array.isArray(c.value) ? c.value.length : c.op === 'between' ? 2 : 1;
  };
  list.forEach((node, i) => {
    if (isObject(node) && ('all' in node || 'any' in node)) {
      const nodeKeys = Object.keys(node);
      const gk = nodeKeys[0];
      const group = gk ? node[gk] : undefined;
      if (nodeKeys.length !== 1 || (gk !== 'all' && gk !== 'any') || !Array.isArray(group) || group.length < 1) {
        issues.push({ path: [key, i], code: 'group_invalid' });
        return;
      }
      group.forEach((cond, j) => {
        if (isObject(cond) && ('all' in cond || 'any' in cond)) {
          issues.push({ path: [key, i, gk, j], code: 'too_deep' });
          return;
        }
        leaves += 1;
        const problem = conditionProblem(cond);
        if (problem) issues.push({ path: [key, i, gk, j], code: problem });
        else countValues(cond);
      });
    } else {
      leaves += 1;
      const problem = conditionProblem(node);
      if (problem) issues.push({ path: [key, i], code: problem });
      else countValues(node);
    }
  });
  if (leaves > MAX_SEGMENT_CONDITIONS) issues.push({ path: [key], code: 'rule_too_long' });
  // Every value becomes a bound parameter of one SQL statement, and Cloudflare D1 allows 100 per statement (the dentist facts use about 40).
  if (values > MAX_RULE_VALUES) issues.push({ path: [key], code: 'too_many_values' });
  return issues;
}

/** The rule schema. Its own error codes (`field_invalid`, `op_invalid`, `value_invalid`, `rule_too_long`...) are in `message`, as everywhere else. */
export const segmentRuleSchema = z.unknown().transform((raw, ctx) => {
  const issues = ruleIssues(raw);
  for (const issue of issues) ctx.issues.push({ code: 'custom', message: issue.code, path: issue.path, input: raw });
  return raw as SegmentRule;
});

/** Count of conditions in a rule (groups are not counted themselves). */
export function countConditions(rule: SegmentRule): number {
  const list = 'all' in rule ? rule.all : rule.any;
  let n = 0;
  for (const node of list) n += 'field' in node ? 1 : ('all' in node ? node.all.length : node.any.length);
  return n;
}

// ---------------------------------------------------------------- built-in segments (the Insights opportunities)

export const BUILTIN_SEGMENT_IDS = OPPORTUNITY_IDS;

// ---------------------------------------------------------------- API shapes

const nameField = z.string('name_invalid').trim().min(1, 'name_invalid').max(80, 'name_invalid');
const descriptionField = z.string('description_invalid').trim().max(300, 'description_invalid');

export const segmentCreateSchema = z.strictObject({
  name: nameField,
  description: descriptionField.optional(),
  rule: segmentRuleSchema,
});
export type SegmentCreateInput = z.infer<typeof segmentCreateSchema>;

export const segmentPatchSchema = z
  .strictObject({
    name: nameField.optional(),
    description: descriptionField.nullable().optional(),
    rule: segmentRuleSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type SegmentPatchInput = z.infer<typeof segmentPatchSchema>;

/** Preview a rule (or a built-in group) without saving anything. */
export const segmentPreviewSchema = z.union([
  z.strictObject({ rule: segmentRuleSchema }),
  z.strictObject({ builtinId: z.enum(OPPORTUNITY_IDS, 'builtin_invalid') }),
  z.strictObject({ segmentId: z.uuid('id_invalid') }),
]);
export type SegmentPreviewInput = z.infer<typeof segmentPreviewSchema>;

export const SEGMENT_PREVIEW_SAMPLE = 20;
export const MAX_CUSTOM_SEGMENTS = 50;

export interface SegmentDto {
  id: string;
  name: string;
  description: string | null;
  rule: SegmentRule;
  /** Set for the six built-in groups (read-only; the rule is just a placeholder). */
  builtinId: OpportunityId | null;
  /** Active dentists in the segment right now (cached up to a minute). */
  count: number;
  createdAt: string;
  updatedAt: string;
}

export interface SegmentsResponse {
  builtin: SegmentDto[];
  custom: SegmentDto[];
  computedAt: string;
}

export interface SegmentPreviewResponse {
  count: number;
  /** The first dentists (names only) so the owner can sanity-check the rule. */
  sample: { id: string; name: string }[];
}
