import { z } from 'zod';
import type { LocalizedText } from './billing.js';
import { emailContentSchema, type EmailContent } from './emailTemplate.js';
import { URL_MAX, isSafeHttpsUrl } from './urls.js';

/**
 * CAMPAIGNS: a message the owner sends to a segment of dentists (or everyone). This branch builds the in-app channels:
 *   - 'announcement' : a banner or pop-up inside the dentist's app,
 *   - 'gift'         : the same message, plus free credits paid into the wallet (owner only).
 * 'email' is a message the owner writes once and the server mails to the dentists who agreed to marketing email (see emailCampaigns.ts);
 * 'whatsapp' and 'autopilot' rows are created by their own screens and never listed here.
 * Privacy: a campaign holds the owner's own text and a segment reference. Nothing about patients, ever.
 */

export const CAMPAIGN_KINDS = ['announcement', 'gift', 'email', 'whatsapp', 'autopilot'] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];
/** The kinds the console can create today. */
export const IN_APP_CAMPAIGN_KINDS = ['announcement', 'gift'] as const;
export type InAppCampaignKind = (typeof IN_APP_CAMPAIGN_KINDS)[number];

export const CAMPAIGN_STATUSES = ['draft', 'active', 'paused', 'ended'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const CAMPAIGN_DISPLAYS = ['banner', 'popup'] as const;
export type CampaignDisplay = (typeof CAMPAIGN_DISPLAYS)[number];

export const CTA_KINDS = ['recharge', 'plans', 'invite', 'link'] as const;
export type CtaKind = (typeof CTA_KINDS)[number];

export const TITLE_MAX = 80;
export const BODY_MAX = 600;
export const CTA_LABEL_MAX = 40;
export { URL_MAX };
export const NAME_MAX = 80;
export const MAX_GIFT_CREDITS = 50;
export const MAX_RECIPIENTS = 100_000;

/** The cache key of the list of live campaigns (apps/api reads it on every sync; every campaign write deletes it). */
export const ACTIVE_CAMPAIGNS_CACHE_KEY = 'campaigns:active:v1';
export const ACTIVE_CAMPAIGNS_CACHE_SECONDS = 60;

export { isSafeHttpsUrl };

// ---------------------------------------------------------------- content

const title = z.string('title_invalid').trim().min(1, 'title_invalid').max(TITLE_MAX, 'title_invalid');
const body = z.string('body_invalid').trim().min(1, 'body_invalid').max(BODY_MAX, 'body_invalid');
const label = z.string('label_invalid').trim().min(1, 'label_invalid').max(CTA_LABEL_MAX, 'label_invalid');

export const campaignCtaSchema = z
  .strictObject({
    kind: z.enum(CTA_KINDS, 'cta_invalid'),
    labelEn: label.optional(),
    labelAr: label.optional(),
    url: z.string('url_invalid').optional(),
  })
  .superRefine((cta, ctx) => {
    if (cta.kind === 'link') {
      if (!cta.url || !isSafeHttpsUrl(cta.url)) ctx.addIssue({ code: 'custom', message: 'url_invalid', path: ['url'] });
      if (!cta.labelEn || !cta.labelAr) ctx.addIssue({ code: 'custom', message: 'label_invalid', path: ['labelEn'] });
    } else if (cta.url !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'url_invalid', path: ['url'] });
    }
  });
export type CampaignCta = z.infer<typeof campaignCtaSchema>;

export const campaignContentSchema = z.strictObject({
  display: z.enum(CAMPAIGN_DISPLAYS, 'display_invalid'),
  titleEn: title,
  titleAr: title,
  bodyEn: body,
  bodyAr: body,
  cta: campaignCtaSchema.optional(),
  dismissible: z.boolean('dismissible_invalid'),
});
export type CampaignContent = z.infer<typeof campaignContentSchema>;

// ---------------------------------------------------------------- requests

const isoTime = z
  .string('date_invalid')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'date_invalid');

const campaignName = z.string('name_invalid').trim().min(1, 'name_invalid').max(NAME_MAX, 'name_invalid');
const segmentRef = z.uuid('segment_invalid').nullable();
const giftCredits = z.number('gift_invalid').int('gift_invalid').min(0, 'gift_invalid').max(MAX_GIFT_CREDITS, 'gift_invalid');
const maxRecipients = z.number('cap_invalid').int('cap_invalid').min(1, 'cap_invalid').max(MAX_RECIPIENTS, 'cap_invalid').nullable();

/** The cross-field rules of a campaign (also run in the console form). Returns issue codes with the field they belong to. */
export function campaignProblems(c: {
  kind: InAppCampaignKind;
  giftCredits: number;
  maxRecipients: number | null;
  startsAt: string | null | undefined;
  endsAt: string | null | undefined;
}): { path: string; code: string }[] {
  const out: { path: string; code: string }[] = [];
  if (c.kind === 'gift') {
    if (c.giftCredits < 1) out.push({ path: 'giftCredits', code: 'gift_required' });
    // A gift always has a ceiling, so the cost can never run away.
    if (c.maxRecipients === null) out.push({ path: 'maxRecipients', code: 'cap_required' });
  } else if (c.giftCredits !== 0) {
    out.push({ path: 'giftCredits', code: 'gift_not_allowed' });
  }
  if (c.startsAt && c.endsAt && Date.parse(c.endsAt) <= Date.parse(c.startsAt)) out.push({ path: 'endsAt', code: 'end_before_start' });
  return out;
}

const campaignShape = {
  kind: z.enum(IN_APP_CAMPAIGN_KINDS, 'kind_invalid'),
  name: campaignName,
  /** null = everyone. */
  segmentId: segmentRef,
  content: campaignContentSchema,
  giftCredits: giftCredits.default(0),
  maxRecipients: maxRecipients.default(null),
  /** null = start as soon as it is activated. */
  startsAt: isoTime.nullable().default(null),
  endsAt: isoTime.nullable().default(null),
};

export const campaignCreateSchema = z.strictObject(campaignShape).superRefine((c, ctx) => {
  for (const p of campaignProblems(c)) ctx.addIssue({ code: 'custom', message: p.code, path: [p.path] });
});
export type CampaignCreateInput = z.infer<typeof campaignCreateSchema>;

/** An email campaign: a name, who gets it, and the message. No gift, no cap, no schedule (it is sent when the owner presses Send). */
export const emailCampaignCreateSchema = z.strictObject({
  kind: z.literal('email', 'kind_invalid'),
  name: campaignName,
  segmentId: segmentRef,
  content: emailContentSchema,
});
export type EmailCampaignCreateInput = z.infer<typeof emailCampaignCreateSchema>;

export const emailCampaignPatchSchema = z
  .strictObject({
    name: campaignName.optional(),
    segmentId: segmentRef.optional(),
    content: emailContentSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type EmailCampaignPatchInput = z.infer<typeof emailCampaignPatchSchema>;

/** `kind` can never change after creation. Only a draft or paused campaign can be edited. */
export const campaignPatchSchema = z
  .strictObject({
    name: campaignName.optional(),
    segmentId: segmentRef.optional(),
    content: campaignContentSchema.optional(),
    giftCredits: giftCredits.optional(),
    maxRecipients: maxRecipients.optional(),
    startsAt: isoTime.nullable().optional(),
    endsAt: isoTime.nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type CampaignPatchInput = z.infer<typeof campaignPatchSchema>;

export const campaignListQuerySchema = z.object({
  status: z.enum([...CAMPAIGN_STATUSES, 'all']).default('all'),
  kind: z.enum(CAMPAIGN_KINDS).optional(),
});

// ---------------------------------------------------------------- the dentist's side

export const ANNOUNCEMENT_EVENT_TYPES = ['seen', 'clicked', 'dismissed'] as const;
export type AnnouncementEventType = (typeof ANNOUNCEMENT_EVENT_TYPES)[number];
export const announcementEventSchema = z.strictObject({ type: z.enum(ANNOUNCEMENT_EVENT_TYPES, 'type_invalid') });

/** One message for the dentist's app, with both languages (the app picks by its own language). Sent inside the sync response. */
export interface AnnouncementDto {
  /** The campaign id (used to report seen / clicked / dismissed). */
  id: string;
  display: CampaignDisplay;
  title: LocalizedText;
  body: LocalizedText;
  cta: { kind: CtaKind; label?: LocalizedText; url?: string } | null;
  dismissible: boolean;
  /** Set when this message came with free credits (already in the wallet): the app refreshes the wallet and celebrates once. */
  gift: { credits: number } | null;
  /** ms epoch the dentist got it. */
  deliveredAt: number;
}

// ---------------------------------------------------------------- the owner's side

export interface CampaignStats {
  delivered: number;
  seen: number;
  clicked: number;
  dismissed: number;
  /** Deliveries that paid a gift, and the piasters paid in total. */
  gifted: number;
  giftTotal: number;
}

export interface CampaignDto {
  id: string;
  kind: CampaignKind;
  name: string;
  status: CampaignStatus;
  segment: { id: string; name: string; builtinId: string | null } | null;
  /** A banner / pop-up for 'announcement' and 'gift'; the subject and body for 'email'. */
  content: CampaignContent | EmailContent;
  giftCredits: number;
  maxRecipients: number | null;
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
  stats: CampaignStats;
  /** Only for kind 'email': how it went (numbers from its delivery rows). */
  email?: EmailCampaignNumbers;
}

/** The numbers of an email campaign that come from its delivery rows. */
export interface EmailCampaignNumbers {
  sent: number;
  failed: number;
  pending: number;
  unsubscribedAfter: number;
  paidWithin7d: number;
}

export interface CampaignsResponse {
  items: CampaignDto[];
  /** Piasters one case costs on the wallet right now (the cost line of a gift uses it). */
  pricePerCase: number;
}

export interface CampaignResponse {
  campaign: CampaignDto;
}

/** What a gift campaign can cost at most: every recipient gets `credits` cases at today's price. */
export function giftCostPiasters(credits: number, recipients: number, pricePerCase: number): number {
  return Math.max(0, credits) * Math.max(0, recipients) * Math.max(0, pricePerCase);
}
