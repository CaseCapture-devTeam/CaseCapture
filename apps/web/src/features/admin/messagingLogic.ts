import {
  MAX_SEGMENT_CONDITIONS,
  OPS_BY_KIND,
  SEGMENT_FIELDS,
  SEGMENT_FIELD_IDS,
  campaignCreateSchema,
  giftCostPiasters,
  isOpportunityId,
  ruleIssues,
  type AnnouncementDto,
  type CampaignContent,
  type CampaignCreateInput,
  type CampaignDisplay,
  type CampaignDto,
  type CampaignStatus,
  type CtaKind,
  type InAppCampaignKind,
  type OpportunityId,
  type SegmentCondition,
  type SegmentFieldId,
  type SegmentOp,
  type SegmentRule,
  type SegmentValue,
} from '@casecapture/shared';

/** Pure helpers of the Messaging page (no React): the rule builder's model, the campaign form's model, validation and cost. */

/* ------------------------------ everyone ------------------------------ */

/** A rule every active dentist matches: used to count "everyone" with the same preview call as any segment. */
export const EVERYONE_RULE: SegmentRule = { all: [{ field: 'daysSinceSignup', op: 'gte', value: 0 }] };

/* ------------------------------ the rule builder ------------------------------ */

export type BuilderNode = { kind: 'cond'; cond: SegmentCondition } | { kind: 'group'; mode: 'all' | 'any'; conds: SegmentCondition[] };
export interface BuilderState {
  mode: 'all' | 'any';
  nodes: BuilderNode[];
}

export const MAX_CONDITIONS = MAX_SEGMENT_CONDITIONS;
export const FIELD_ORDER: readonly SegmentFieldId[] = SEGMENT_FIELD_IDS;
/** Operators in the order the dropdown lists them. */
export const opsFor = (field: SegmentFieldId): readonly SegmentOp[] => OPS_BY_KIND[SEGMENT_FIELDS[field].kind];

const NUMBER_DEFAULTS: Partial<Record<SegmentFieldId, number>> = { planEndsInDays: 7, daysSinceActive: 14, daysSinceSignup: 30 };

/** The value a freshly picked field/operator starts with (always valid, so the builder never holds a half-made row). */
export function defaultValueFor(field: SegmentFieldId, op: SegmentOp): SegmentValue {
  const def = SEGMENT_FIELDS[field];
  const one: string | number | boolean = def.kind === 'bool' ? true : def.kind === 'number' ? (NUMBER_DEFAULTS[field] ?? 1) : (def.values?.[0] ?? def.suggestions?.[0] ?? 'ortho');
  if (op === 'in') return [one];
  if (op === 'between') {
    const lo = one as number;
    return [lo, Math.min(def.max ?? 1_000_000, lo + 10)];
  }
  return one;
}

export function newCondition(field: SegmentFieldId = 'planState'): SegmentCondition {
  const op: SegmentOp = SEGMENT_FIELDS[field].kind === 'number' ? 'gte' : 'eq';
  return { field, op, value: defaultValueFor(field, op) } as SegmentCondition;
}

/** Pick another field: the operator and value start again for that kind of field. */
export const changeField = (_cond: SegmentCondition, field: SegmentFieldId): SegmentCondition => newCondition(field);

/** Pick another operator, carrying the value over where it makes sense (one value <-> a list <-> a range). */
export function changeOp(cond: SegmentCondition, op: SegmentOp): SegmentCondition {
  const first = Array.isArray(cond.value) ? cond.value[0] : cond.value;
  const def = SEGMENT_FIELDS[cond.field];
  if (first === undefined) return { ...cond, op, value: defaultValueFor(cond.field, op) } as SegmentCondition;
  if (op === 'in') return { ...cond, op, value: [first] } as SegmentCondition;
  if (op === 'between') {
    const lo = first as number;
    const hi = Array.isArray(cond.value) && cond.value.length === 2 ? (cond.value[1] as number) : Math.min(def.max ?? 1_000_000, lo + 10);
    return { ...cond, op, value: [lo, Math.max(lo, hi)] } as SegmentCondition;
  }
  return { ...cond, op, value: first } as SegmentCondition;
}

export function toBuilder(rule: SegmentRule): BuilderState {
  const mode = 'all' in rule ? 'all' : 'any';
  const list = 'all' in rule ? rule.all : rule.any;
  return {
    mode,
    nodes: list.map((n): BuilderNode => {
      if ('field' in n) return { kind: 'cond', cond: n };
      return 'all' in n ? { kind: 'group', mode: 'all', conds: n.all } : { kind: 'group', mode: 'any', conds: n.any };
    }),
  };
}

export function toRule(state: BuilderState): SegmentRule {
  const nodes = state.nodes.map((n) => (n.kind === 'cond' ? n.cond : n.mode === 'all' ? { all: n.conds } : { any: n.conds }));
  return (state.mode === 'all' ? { all: nodes } : { any: nodes }) as SegmentRule;
}

export const countRows = (state: BuilderState): number => state.nodes.reduce((n, node) => n + (node.kind === 'cond' ? 1 : node.conds.length), 0);
export const canAddRow = (state: BuilderState): boolean => countRows(state) < MAX_CONDITIONS;

export const initialBuilder = (): BuilderState => ({ mode: 'all', nodes: [{ kind: 'cond', cond: newCondition('planState') }] });

/** Why the builder's rule cannot be saved or counted yet (empty list = fine). Codes are the server's own. */
export function builderProblems(state: BuilderState): string[] {
  if (state.nodes.length === 0) return ['rule_empty'];
  if (state.nodes.some((n) => n.kind === 'group' && n.conds.length === 0)) return ['group_invalid'];
  return [...new Set(ruleIssues(toRule(state)).map((i) => i.code))];
}

/** Update the n-th top-level node (immutably). */
export const replaceNode = (state: BuilderState, index: number, node: BuilderNode | null): BuilderState => ({
  ...state,
  nodes: node ? state.nodes.map((n, i) => (i === index ? node : n)) : state.nodes.filter((_, i) => i !== index),
});

/** Values of a condition as an array (for the "is one of" checkboxes). */
export const valuesOf = (c: SegmentCondition): (string | number | boolean)[] => (Array.isArray(c.value) ? c.value : [c.value]);

/* ------------------------------ the campaign form ------------------------------ */

export interface CampaignForm {
  kind: InAppCampaignKind;
  name: string;
  /** null = everyone */
  segmentId: string | null;
  display: CampaignDisplay;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  ctaKind: CtaKind | 'none';
  labelEn: string;
  labelAr: string;
  url: string;
  dismissible: boolean;
  giftCredits: string;
  maxRecipients: string;
  startMode: 'now' | 'later';
  /** `YYYY-MM-DDTHH:mm`, the local time an `<input type="datetime-local">` holds. */
  startsAt: string;
  endMode: 'never' | 'on';
  endsAt: string;
}

export const emptyCampaignForm = (kind: InAppCampaignKind = 'announcement'): CampaignForm => ({
  kind,
  name: '',
  segmentId: null,
  display: 'banner',
  titleEn: '',
  titleAr: '',
  bodyEn: '',
  bodyAr: '',
  ctaKind: 'none',
  labelEn: '',
  labelAr: '',
  url: '',
  dismissible: true,
  giftCredits: kind === 'gift' ? '1' : '0',
  maxRecipients: kind === 'gift' ? '50' : '',
  startMode: 'now',
  startsAt: '',
  endMode: 'never',
  endsAt: '',
});

const pad = (n: number) => String(n).padStart(2, '0');
/** An ISO time as the local `YYYY-MM-DDTHH:mm` an input holds. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** The local `YYYY-MM-DDTHH:mm` from an input as an ISO time (null when it is empty or not a date). */
export function fromLocalInput(local: string): string | null {
  if (!local) return null;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formFromCampaign(c: CampaignDto): CampaignForm {
  const content = c.content as CampaignContent; // the banner form is only opened for banner, pop-up and gift campaigns
  const cta = content.cta;
  return {
    kind: (c.kind === 'gift' ? 'gift' : 'announcement') as InAppCampaignKind,
    name: c.name,
    segmentId: c.segment?.id ?? null,
    display: content.display,
    titleEn: content.titleEn,
    titleAr: content.titleAr,
    bodyEn: content.bodyEn,
    bodyAr: content.bodyAr,
    ctaKind: cta?.kind ?? 'none',
    labelEn: cta?.labelEn ?? '',
    labelAr: cta?.labelAr ?? '',
    url: cta?.url ?? '',
    dismissible: content.dismissible,
    giftCredits: String(c.giftCredits),
    maxRecipients: c.maxRecipients === null ? '' : String(c.maxRecipients),
    startMode: 'later',
    startsAt: toLocalInput(c.startsAt),
    endMode: c.endsAt ? 'on' : 'never',
    endsAt: c.endsAt ? toLocalInput(c.endsAt) : '',
  };
}

const intOrNaN = (s: string): number => (/^\d{1,9}$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

/** The content part of the form, as the server's shape (a link keeps its address and both labels; other buttons may keep optional labels). */
export function contentFromForm(f: CampaignForm): CampaignContent {
  const cta =
    f.ctaKind === 'none'
      ? undefined
      : {
          kind: f.ctaKind,
          ...(f.labelEn.trim() ? { labelEn: f.labelEn.trim() } : {}),
          ...(f.labelAr.trim() ? { labelAr: f.labelAr.trim() } : {}),
          ...(f.ctaKind === 'link' ? { url: f.url.trim() } : {}),
        };
  return { display: f.display, titleEn: f.titleEn.trim(), titleAr: f.titleAr.trim(), bodyEn: f.bodyEn.trim(), bodyAr: f.bodyAr.trim(), ...(cta ? { cta } : {}), dismissible: f.dismissible };
}

export type FormResult = { ok: true; body: CampaignCreateInput } | { ok: false; errors: Record<string, string> };

/**
 * The form as a request body, or the problems per field (same paths and codes the server answers with, so one set of
 * sentences serves both). Dates: "start now" sends no date; "start later" and "end on" need a real date.
 */
export function buildCampaignBody(f: CampaignForm): FormResult {
  const errors: Record<string, string> = {};
  const startsAt = f.startMode === 'later' ? fromLocalInput(f.startsAt) : null;
  const endsAt = f.endMode === 'on' ? fromLocalInput(f.endsAt) : null;
  if (f.startMode === 'later' && !startsAt) errors.startsAt = 'date_invalid';
  if (f.endMode === 'on' && !endsAt) errors.endsAt = 'date_invalid';
  const giftCredits = f.kind === 'gift' ? intOrNaN(f.giftCredits) : 0;
  const maxRecipients = f.maxRecipients.trim() === '' ? null : intOrNaN(f.maxRecipients);
  if (f.kind === 'gift' && Number.isNaN(giftCredits)) errors.giftCredits = 'gift_invalid';
  if (maxRecipients !== null && Number.isNaN(maxRecipients)) errors.maxRecipients = 'cap_invalid';

  const body = {
    kind: f.kind,
    name: f.name,
    segmentId: f.segmentId,
    content: contentFromForm(f),
    giftCredits: Number.isNaN(giftCredits) ? 0 : giftCredits,
    maxRecipients: maxRecipients !== null && Number.isNaN(maxRecipients) ? null : maxRecipients,
    startsAt,
    endsAt,
  };
  const parsed = campaignCreateSchema.safeParse(body);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'form';
      errors[key] ??= issue.message;
    }
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, body: parsed.data as CampaignCreateInput };
}

/* ------------------------------ cost ------------------------------ */

export interface GiftCost {
  /** Dentists who can get the gift: the segment's size, never more than the cap. */
  recipients: number;
  credits: number;
  piasters: number;
}

/** "Up to 23 dentists x 1 case = up to EGP 230": null while something it needs is not known or valid yet. */
export function giftCost(f: Pick<CampaignForm, 'giftCredits' | 'maxRecipients'>, audience: number | null, pricePerCase: number): GiftCost | null {
  const credits = intOrNaN(f.giftCredits);
  if (audience === null || Number.isNaN(credits) || credits < 1 || pricePerCase <= 0) return null;
  const cap = f.maxRecipients.trim() === '' ? Number.NaN : intOrNaN(f.maxRecipients);
  const recipients = Number.isNaN(cap) ? audience : Math.min(audience, cap);
  return { recipients, credits, piasters: giftCostPiasters(credits, recipients, pricePerCase) };
}

/* ------------------------------ preview ------------------------------ */

/** The form as the dentist's app would receive it (for the live preview). Empty text shows as a gentle placeholder. */
export function previewAnnouncement(f: CampaignForm, placeholders: { title: string; body: string }): AnnouncementDto {
  const credits = f.kind === 'gift' ? intOrNaN(f.giftCredits) : Number.NaN;
  const cta = f.ctaKind === 'none' ? null : { kind: f.ctaKind, ...(f.labelEn.trim() && f.labelAr.trim() ? { label: { en: f.labelEn.trim(), ar: f.labelAr.trim() } } : {}), ...(f.ctaKind === 'link' ? { url: f.url.trim() } : {}) };
  return {
    id: 'preview',
    display: f.display,
    title: { en: f.titleEn.trim() || placeholders.title, ar: f.titleAr.trim() || placeholders.title },
    body: { en: f.bodyEn.trim() || placeholders.body, ar: f.bodyAr.trim() || placeholders.body },
    cta,
    dismissible: f.dismissible,
    gift: !Number.isNaN(credits) && credits > 0 ? { credits } : null,
    deliveredAt: 0,
  };
}

/* ------------------------------ list helpers ------------------------------ */

export const STATUS_TONE: Record<CampaignStatus, 'neutral' | 'ok' | 'warn' | 'accent'> = { draft: 'neutral', active: 'ok', paused: 'warn', ended: 'neutral' };

export type CampaignAction = 'edit' | 'activate' | 'resume' | 'pause' | 'end' | 'duplicate';

/** What can be done to a campaign, for a person who is (or is not) the owner. Gifts can only be created, edited, started and copied by the owner. */
export function campaignActions(c: Pick<CampaignDto, 'kind' | 'status'>, isOwner: boolean): CampaignAction[] {
  const gift = c.kind === 'gift';
  const ownerOk = !gift || isOwner;
  switch (c.status) {
    case 'draft':
      return [...(ownerOk ? (['edit', 'activate', 'duplicate'] as const) : []), 'end'];
    case 'active':
      return ['pause', 'end', ...(ownerOk ? (['duplicate'] as const) : [])];
    case 'paused':
      return [...(ownerOk ? (['edit', 'resume', 'duplicate'] as const) : []), 'end'];
    default:
      return ownerOk ? ['duplicate'] : [];
  }
}

/** `?segment=<opportunity id>` from the Insights page: the stored segment row of that built-in group, or null. */
export function segmentIdForParam(param: string | null | undefined, builtin: readonly { id: string; builtinId: string | null }[]): string | null {
  if (!param) return null;
  if (isOpportunityId(param)) return builtin.find((s) => s.builtinId === (param as OpportunityId))?.id ?? null;
  return builtin.find((s) => s.id === param)?.id ?? null;
}

/** How much of the audience a gift campaign has used up (0..1), for the progress cell. */
export const capUsed = (c: Pick<CampaignDto, 'maxRecipients' | 'stats'>): number | null => (c.maxRecipients ? Math.min(1, c.stats.delivered / c.maxRecipients) : null);
