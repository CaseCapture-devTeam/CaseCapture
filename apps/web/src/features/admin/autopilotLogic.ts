import {
  AUTOPILOT_CTA_KINDS,
  AUTOPILOT_TEMPLATES,
  autopilotProblems,
  campaignContentSchema,
  giftCostPiasters,
  type AnnouncementDto,
  type AutopilotKey,
  type AutopilotPatchInput,
  type AutopilotRuleDto,
  type CampaignContent,
  type CampaignDisplay,
} from '@casecapture/shared';

/** Pure helpers of the Autopilot tab (no React): the rule form, its checks and the gift cost. */

export interface RuleForm {
  display: CampaignDisplay;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  ctaKind: (typeof AUTOPILOT_CTA_KINDS)[number] | 'none';
  labelEn: string;
  labelAr: string;
  dismissible: boolean;
  cooldownDays: string;
  giftCredits: string;
  monthlyGiftCap: string;
}

function contentToForm(content: CampaignContent): Omit<RuleForm, 'cooldownDays' | 'giftCredits' | 'monthlyGiftCap'> {
  const cta = content.cta;
  return {
    display: content.display,
    titleEn: content.titleEn,
    titleAr: content.titleAr,
    bodyEn: content.bodyEn,
    bodyAr: content.bodyAr,
    ctaKind: cta && (AUTOPILOT_CTA_KINDS as readonly string[]).includes(cta.kind) ? (cta.kind as RuleForm['ctaKind']) : 'none',
    labelEn: cta?.labelEn ?? '',
    labelAr: cta?.labelAr ?? '',
    dismissible: content.dismissible,
  };
}

export const ruleFormFrom = (rule: Pick<AutopilotRuleDto, 'content' | 'cooldownDays' | 'giftCredits' | 'monthlyGiftCap'>): RuleForm => ({
  ...contentToForm(rule.content),
  cooldownDays: String(rule.cooldownDays),
  giftCredits: String(rule.giftCredits),
  monthlyGiftCap: rule.monthlyGiftCap === null ? '' : String(rule.monthlyGiftCap),
});

/** The template's own text, button and cooldown, and no gift: "Reset to default". */
export const ruleFormFromTemplate = (key: AutopilotKey): RuleForm => {
  const t = AUTOPILOT_TEMPLATES[key];
  return ruleFormFrom({ content: t.content, cooldownDays: t.cooldownDays, giftCredits: 0, monthlyGiftCap: null });
};

export function ruleContentFromForm(f: RuleForm): CampaignContent {
  const cta = f.ctaKind === 'none' ? undefined : { kind: f.ctaKind, ...(f.labelEn.trim() ? { labelEn: f.labelEn.trim() } : {}), ...(f.labelAr.trim() ? { labelAr: f.labelAr.trim() } : {}) };
  return { display: f.display, titleEn: f.titleEn.trim(), titleAr: f.titleAr.trim(), bodyEn: f.bodyEn.trim(), bodyAr: f.bodyAr.trim(), ...(cta ? { cta } : {}), dismissible: f.dismissible };
}

const whole = (s: string): number => (/^\d{1,9}$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

export type RuleResult = { ok: true; body: AutopilotPatchInput } | { ok: false; errors: Record<string, string> };

/**
 * The rule form as a PATCH body, or the problems per field (the server's own paths and codes). Only the owner's request carries the gift
 * fields: anyone else's body never mentions them, so a text edit by someone else can never touch a gift.
 */
export function buildRulePatch(f: RuleForm, opts: { isOwner: boolean }): RuleResult {
  const errors: Record<string, string> = {};
  const cooldownDays = whole(f.cooldownDays);
  if (Number.isNaN(cooldownDays) || cooldownDays < 1 || cooldownDays > 365) errors.cooldownDays = 'cooldown_invalid';
  const content = ruleContentFromForm(f);
  const parsed = campaignContentSchema.safeParse(content);
  if (!parsed.success) for (const issue of parsed.error.issues) errors[`content.${issue.path.join('.')}`] ??= issue.message;
  let giftCredits = 0;
  let monthlyGiftCap: number | null = null;
  if (opts.isOwner) {
    giftCredits = whole(f.giftCredits);
    if (Number.isNaN(giftCredits) || giftCredits > 20) errors.giftCredits = 'gift_invalid';
    if (f.monthlyGiftCap.trim() !== '') {
      const cap = whole(f.monthlyGiftCap);
      if (Number.isNaN(cap) || cap < 1 || cap > 100_000) errors.monthlyGiftCap = 'cap_invalid';
      else monthlyGiftCap = cap;
    }
    if (!errors.giftCredits) for (const p of autopilotProblems({ content, cooldownDays: Number.isNaN(cooldownDays) ? 1 : cooldownDays, giftCredits, monthlyGiftCap })) errors[p.path] ??= p.code;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, body: { content, cooldownDays, ...(opts.isOwner ? { giftCredits, monthlyGiftCap } : {}) } };
}

/** What a rule's gift costs: per dentist, and at most per month (null while the numbers are not valid yet). */
export function ruleGiftCost(f: Pick<RuleForm, 'giftCredits' | 'monthlyGiftCap'>, pricePerCase: number): { credits: number; perDentist: number; cap: number; monthlyMax: number } | null {
  const credits = whole(f.giftCredits);
  const cap = whole(f.monthlyGiftCap);
  if (Number.isNaN(credits) || Number.isNaN(cap) || credits < 1 || cap < 1 || pricePerCase <= 0) return null;
  return { credits, perDentist: giftCostPiasters(credits, 1, pricePerCase), cap, monthlyMax: giftCostPiasters(credits, cap, pricePerCase) };
}

/** The rule form as the dentist's app would show it (for the live preview). */
export function previewRule(f: RuleForm, placeholders: { title: string; body: string }): AnnouncementDto {
  const credits = whole(f.giftCredits);
  return {
    id: 'preview',
    display: f.display,
    title: { en: f.titleEn.trim() || placeholders.title, ar: f.titleAr.trim() || placeholders.title },
    body: { en: f.bodyEn.trim() || placeholders.body, ar: f.bodyAr.trim() || placeholders.body },
    cta: f.ctaKind === 'none' ? null : { kind: f.ctaKind, ...(f.labelEn.trim() && f.labelAr.trim() ? { label: { en: f.labelEn.trim(), ar: f.labelAr.trim() } } : {}) },
    dismissible: f.dismissible,
    gift: !Number.isNaN(credits) && credits > 0 ? { credits } : null,
    deliveredAt: 0,
  };
}

/** True when the form differs from what the rule has now. */
export const ruleFormChanged = (a: RuleForm, b: RuleForm): boolean => JSON.stringify(a) !== JSON.stringify(b);
