import { z } from 'zod';
import { campaignContentSchema, type CampaignContent, type CampaignStats } from './campaigns.js';
import type { OpportunityId } from './insights.js';
import type { SegmentRule } from './segments.js';

/**
 * AUTOPILOT: standing rules that behave like always-on campaigns. A rule has a fixed audience (a built-in Insights group or a
 * small rule), a message the owner can edit, and a cooldown. It is evaluated for a dentist when their app syncs, exactly like a
 * live campaign (the same single batched read). Rules start switched off.
 *
 * Only dentists who open the app can be reached in-app. The two Insights groups made of dentists who do NOT open it
 * (`quiet_14d`, `never_created_case`) have no Autopilot rule and no in-app campaign: they are WhatsApp lists only.
 */

export const AUTOPILOT_KEYS = ['trial_finished', 'plan_ending_3d', 'one_credit_left', 'first_export_invite', 'would_save_on_monthly'] as const;
export type AutopilotKey = (typeof AUTOPILOT_KEYS)[number];
export const isAutopilotKey = (v: string): v is AutopilotKey => (AUTOPILOT_KEYS as readonly string[]).includes(v);

/** Built-in groups that cannot be reached inside the app (the dentists in them do not open it): WhatsApp lists only. */
export const WHATSAPP_ONLY_BUILTINS = ['quiet_14d', 'never_created_case'] as const satisfies readonly OpportunityId[];
export const isWhatsappOnlyBuiltin = (id: string | null | undefined): boolean => !!id && (WHATSAPP_ONLY_BUILTINS as readonly string[]).includes(id);

/** The audience of a template: a built-in Insights group, or a small rule over the same facts segments use. */
export type AutopilotAudience = { builtinId: OpportunityId; rule?: undefined } | { builtinId?: undefined; rule: SegmentRule };

export interface AutopilotTemplate {
  key: AutopilotKey;
  audience: AutopilotAudience;
  /** The text the owner starts from (and "Reset to default" returns to). */
  content: CampaignContent;
  cooldownDays: number;
}

const banner = (titleEn: string, titleAr: string, bodyEn: string, bodyAr: string, cta: CampaignContent['cta'], display: CampaignContent['display'] = 'banner'): CampaignContent => ({
  display,
  titleEn,
  titleAr,
  bodyEn,
  bodyAr,
  ...(cta ? { cta } : {}),
  dismissible: true,
});

export const AUTOPILOT_TEMPLATES: Record<AutopilotKey, AutopilotTemplate> = {
  trial_finished: {
    key: 'trial_finished',
    audience: { builtinId: 'trial_used_up_unpaid' },
    cooldownDays: 7,
    content: banner(
      'Your free cases are finished',
      'انتهت حالاتك المجانية',
      'Recharge to keep presenting your cases in minutes.',
      'اشحن رصيدك لتواصل تقديم حالاتك في دقائق.',
      { kind: 'recharge' },
      'popup',
    ),
  },
  plan_ending_3d: {
    key: 'plan_ending_3d',
    audience: { rule: { all: [{ field: 'planEndsInDays', op: 'lte', value: 3 }] } },
    cooldownDays: 7,
    content: banner('Your plan ends in a few days', 'تنتهي باقتك خلال أيام', 'Renew now so your cases keep exporting without a break.', 'جدّد الآن لتستمر حالاتك في التصدير دون انقطاع.', { kind: 'plans' }),
  },
  one_credit_left: {
    key: 'one_credit_left',
    audience: { builtinId: 'one_credit_left' },
    cooldownDays: 14,
    content: banner('You are almost out of credits', 'رصيدك على وشك النفاد', 'Top up so your next case is never held back.', 'اشحن رصيدك حتى لا تتأخر حالتك القادمة.', { kind: 'recharge' }),
  },
  first_export_invite: {
    key: 'first_export_invite',
    audience: { rule: { all: [{ field: 'daysSinceFirstExport', op: 'lte', value: 7 }, { field: 'invitedCount', op: 'lte', value: 0 }] } },
    cooldownDays: 30,
    content: banner('Invite a colleague and get free cases', 'ادعُ زميلًا واحصل على حالات مجانية', 'Share CaseCapture with a colleague. You both benefit.', 'شارك كيس كابتشر مع زميل. تستفيدان معًا.', { kind: 'invite' }),
  },
  would_save_on_monthly: {
    key: 'would_save_on_monthly',
    audience: { builtinId: 'credits_would_save_on_monthly' },
    cooldownDays: 30,
    content: banner('A monthly plan would cost you less', 'الباقة الشهرية ستكلفك أقل', 'At your pace a plan is cheaper than paying per case.', 'بمعدل استخدامك تكون الباقة أرخص من الدفع عن كل حالة.', { kind: 'plans' }),
  },
};

/** Buttons an Autopilot rule may carry (no free-form link: a standing rule only points inside the app). */
export const AUTOPILOT_CTA_KINDS = ['recharge', 'plans', 'invite'] as const;

export const MAX_COOLDOWN_DAYS = 365;
export const MAX_AUTOPILOT_GIFT = 20;
export const MAX_MONTHLY_GIFT_CAP = 100_000;

/** Problems across the fields of a rule (also run by the console form). Codes are the same ones the API answers with. */
export function autopilotProblems(r: { content: CampaignContent; cooldownDays: number; giftCredits: number; monthlyGiftCap: number | null }): { path: string; code: string }[] {
  const out: { path: string; code: string }[] = [];
  if (r.content.cta && !(AUTOPILOT_CTA_KINDS as readonly string[]).includes(r.content.cta.kind)) out.push({ path: 'content.cta.kind', code: 'cta_invalid' });
  if (r.giftCredits > 0 && r.monthlyGiftCap === null) out.push({ path: 'monthlyGiftCap', code: 'cap_required' });
  if (r.giftCredits === 0 && r.monthlyGiftCap !== null) out.push({ path: 'monthlyGiftCap', code: 'cap_not_allowed' });
  return out;
}

const cooldown = z.number('cooldown_invalid').int('cooldown_invalid').min(1, 'cooldown_invalid').max(MAX_COOLDOWN_DAYS, 'cooldown_invalid');
const gift = z.number('gift_invalid').int('gift_invalid').min(0, 'gift_invalid').max(MAX_AUTOPILOT_GIFT, 'gift_invalid');
const cap = z.number('cap_invalid').int('cap_invalid').min(1, 'cap_invalid').max(MAX_MONTHLY_GIFT_CAP, 'cap_invalid').nullable();

/** PATCH /v1/admin/autopilot/:key. Gift fields (and switching on a rule that has a gift) need the owner. */
export const autopilotPatchSchema = z
  .strictObject({
    enabled: z.boolean('flag_invalid').optional(),
    content: campaignContentSchema.optional(),
    cooldownDays: cooldown.optional(),
    giftCredits: gift.optional(),
    monthlyGiftCap: cap.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type AutopilotPatchInput = z.infer<typeof autopilotPatchSchema>;

export interface AutopilotRuleDto {
  key: AutopilotKey;
  enabled: boolean;
  /** The built-in group the rule is tied to, or null when it uses a small rule of its own. */
  builtinId: OpportunityId | null;
  content: CampaignContent;
  cooldownDays: number;
  giftCredits: number;
  monthlyGiftCap: number | null;
  /** The rule's button is "invite": it only shows while the owner has invites switched on. */
  needsInvites: boolean;
  /** Dentists matching right now (cached up to a minute). */
  audienceCount: number;
  /** The last 30 days. */
  stats: CampaignStats;
  /** True while the text, button, cooldown and gift are exactly the template's. */
  isDefault: boolean;
  updatedAt: string;
}

export interface AutopilotResponse {
  rules: AutopilotRuleDto[];
  /** The two groups that have no Autopilot rule because those dentists do not open the app. */
  whatsappOnly: { id: OpportunityId; count: number }[];
  referralsEnabled: boolean;
  pricePerCase: number;
  settings: MessagingSettings;
}

// ---------------------------------------------------------------- limits (the "messaging" settings)

/**
 * How often one dentist may get a NEW marketing message, across every campaign and rule: within `frequencyHours`, at most
 * `maxPopups` new pop-ups and `maxBanners` new banners. (A message already delivered keeps showing until closed.)
 */
export const messagingSettingsSchema = z.strictObject({
  frequencyHours: z.number('frequency_invalid').int('frequency_invalid').min(1, 'frequency_invalid').max(168, 'frequency_invalid'),
  maxPopups: z.number('popups_invalid').int('popups_invalid').min(0, 'popups_invalid').max(5, 'popups_invalid'),
  maxBanners: z.number('popups_invalid').int('popups_invalid').min(0, 'popups_invalid').max(5, 'popups_invalid'),
  /** A WhatsApp list warns when a dentist was contacted by ANY list within this many days (0 = no warning). */
  whatsappRecentDays: z.number('recent_invalid').int('recent_invalid').min(0, 'recent_invalid').max(90, 'recent_invalid'),
});
export type MessagingSettings = z.infer<typeof messagingSettingsSchema>;
export const DEFAULT_MESSAGING_SETTINGS: MessagingSettings = { frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 };
export const MESSAGING_SETTINGS_KEY = 'messaging';

// ---------------------------------------------------------------- WhatsApp lists

export const WHATSAPP_VARIABLES = ['name', 'firstName', 'casesLeft', 'planEnds', 'inviteLink'] as const;
export type WhatsappVariable = (typeof WHATSAPP_VARIABLES)[number];
export const WHATSAPP_TEMPLATE_MAX = 800;

const VARIABLE_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Every `{{name}}` in a template, in order (the raw name between the braces). */
export function templateVariables(template: string): string[] {
  return [...template.matchAll(VARIABLE_RE)].map((m) => m[1] ?? '');
}

/** The variables a template uses that are not on the whitelist (shown as an error in the editor; the server refuses to save them). */
export function unknownVariables(template: string): string[] {
  return [...new Set(templateVariables(template).filter((v) => !(WHATSAPP_VARIABLES as readonly string[]).includes(v)))];
}

/** What the variables are for one dentist (empty text when unknown). */
export type WhatsappVars = Record<WhatsappVariable, string>;

/** Fill a template in. Whitelisted variables only; anything else is left exactly as written (the editor already refuses it). */
export function renderWhatsappTemplate(template: string, vars: WhatsappVars): string {
  return template.replace(VARIABLE_RE, (whole, raw: string) => ((WHATSAPP_VARIABLES as readonly string[]).includes(raw) ? vars[raw as WhatsappVariable] : whole)).replace(/[ \t]+\n/g, '\n').trim();
}

/** Good starting texts per built-in group; any other segment starts from the generic one. */
export const DEFAULT_WHATSAPP_TEMPLATES: Record<string, { en: string; ar: string }> = {
  generic: {
    en: 'Hello Dr {{firstName}}, this is the CaseCapture team. Can we help you with anything?',
    ar: 'مرحبًا دكتور {{firstName}}، معك فريق كيس كابتشر. هل نستطيع مساعدتك في شيء؟',
  },
  quiet_14d: {
    en: 'Hello Dr {{firstName}}, we have not seen you on CaseCapture for a while. Is there anything we can help with? Open the app here: {{inviteLink}}',
    ar: 'مرحبًا دكتور {{firstName}}، لم نرك على كيس كابتشر منذ فترة. هل هناك ما نساعدك به؟',
  },
  never_created_case: {
    en: 'Hello Dr {{firstName}}, welcome to CaseCapture. Want a quick hand creating your first case? Just reply here.',
    ar: 'مرحبًا دكتور {{firstName}}، أهلًا بك في كيس كابتشر. هل تريد مساعدة سريعة لإنشاء أول حالة؟ ردّ علينا هنا.',
  },
  trial_used_up_unpaid: {
    en: 'Hello Dr {{firstName}}, you have used all your free cases. Reply here and we will help you pick the best way to continue.',
    ar: 'مرحبًا دكتور {{firstName}}، استخدمت كل حالاتك المجانية. ردّ علينا لنساعدك في اختيار أفضل طريقة للاستمرار.',
  },
  plan_ends_7d: {
    en: 'Hello Dr {{firstName}}, your plan ends on {{planEnds}}. Reply here if you would like to renew.',
    ar: 'مرحبًا دكتور {{firstName}}، تنتهي باقتك في {{planEnds}}. ردّ علينا إن أردت التجديد.',
  },
  one_credit_left: {
    en: 'Hello Dr {{firstName}}, you have {{casesLeft}} case(s) of credit left. Reply here if you would like to top up.',
    ar: 'مرحبًا دكتور {{firstName}}، تبقّى لديك {{casesLeft}} من الحالات في رصيدك. ردّ علينا إن أردت الشحن.',
  },
};

const templateText = z
  .string('template_invalid')
  .trim()
  .min(1, 'template_invalid')
  .max(WHATSAPP_TEMPLATE_MAX, 'template_invalid')
  .refine((v) => unknownVariables(v).length === 0, 'template_unknown_variable');

/** PUT /v1/admin/whatsapp/lists/:segmentId/template */
export const whatsappTemplateSchema = z.strictObject({
  templateEn: templateText,
  templateAr: templateText,
  /** Used for every dentist: the server does not know which language a dentist uses in the app. */
  language: z.enum(['en', 'ar'], 'lang_invalid'),
});
export type WhatsappTemplateInput = z.infer<typeof whatsappTemplateSchema>;

export const whatsappContactSchema = z.strictObject({ userId: z.uuid('id_invalid') });

export const WHATSAPP_FILTERS = ['all', 'not_contacted'] as const;
export const whatsappListQuerySchema = z.object({
  segmentId: z.uuid(),
  filter: z.enum(WHATSAPP_FILTERS).default('all'),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export interface WhatsappItemDto {
  userId: string;
  name: string;
  phone: string;
  specialty: string | null;
  governorate: string | null;
  lastActiveAt: string | null;
  /** The numbers the template can use for this dentist. */
  vars: WhatsappVars;
  /** Contacted through THIS list (null = not yet). */
  contacted: { at: string; by: { id: string; name: string } | null } | null;
  /** Contacted through ANY list within the warning window (the newest one), when that was not this list. */
  recent: { at: string; list: string } | null;
}

export interface WhatsappListResponse {
  segment: { id: string; name: string; builtinId: string | null };
  template: { templateEn: string; templateAr: string; language: 'en' | 'ar' };
  /** True once the owner saved a template for this list (otherwise the shown one is the default). */
  templateSaved: boolean;
  items: WhatsappItemDto[];
  total: number;
  nextCursor: string | null;
  recentDays: number;
}

export interface WhatsappContactResponse {
  contacted: { at: string; by: { id: string; name: string } | null };
  /** False when another staff member had already marked this dentist (their mark stays). */
  created: boolean;
}
