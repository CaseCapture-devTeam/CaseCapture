import { OPPORTUNITY_IDS, type CampaignDto, type CampaignsResponse, type EmailStats, type EmailStatusResponse, type SegmentDto, type SegmentsResponse } from '@casecapture/shared';

/** Test data for the Messaging screens (used by the .ui.test files only). */

const COUNTS: Record<string, number> = { trial_used_up_unpaid: 2, plan_ends_7d: 1, credits_would_save_on_monthly: 0, one_credit_left: 2, quiet_14d: 5, never_created_case: 1 };

export const builtinId = (n: number) => `5e6d0c00-0000-4000-8000-00000000000${n}`;
export const CUSTOM_ID = '7a000000-0000-4000-8000-000000000001';

export const SEGMENTS: SegmentsResponse = {
  builtin: OPPORTUNITY_IDS.map(
    (id, i): SegmentDto => ({ id: builtinId(i + 1), name: id, description: null, rule: { all: [] }, builtinId: id, count: COUNTS[id]!, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }),
  ),
  custom: [
    {
      id: CUSTOM_ID,
      name: 'Cairo orthodontists',
      description: null,
      rule: { all: [{ field: 'governorate', op: 'eq', value: 'cairo' }, { field: 'specialty', op: 'eq', value: 'ortho' }] },
      builtinId: null,
      count: 23,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    },
  ],
  computedAt: '2026-10-02T12:00:00.000Z',
};

const CONTENT = { display: 'banner', titleEn: 'Spring offer', titleAr: 'عرض الربيع', bodyEn: 'Recharge today', bodyAr: 'اشحن اليوم', cta: { kind: 'recharge' }, dismissible: true } as const;
const stats = (over: Partial<CampaignDto['stats']> = {}): CampaignDto['stats'] => ({ delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0, ...over });

export const campaign = (over: Partial<CampaignDto> = {}): CampaignDto => ({
  id: '11111111-0000-4000-8000-000000000001',
  kind: 'announcement',
  name: 'Spring offer',
  status: 'draft',
  segment: null,
  content: CONTENT,
  giftCredits: 0,
  maxRecipients: null,
  startsAt: '2026-10-02T09:00:00.000Z',
  endsAt: null,
  createdAt: '2026-10-02T09:00:00.000Z',
  updatedAt: '2026-10-02T09:00:00.000Z',
  stats: stats(),
  ...over,
});

export const LIVE = campaign({ id: '11111111-0000-4000-8000-000000000002', name: 'Live banner', status: 'active', stats: stats({ delivered: 40, seen: 31, clicked: 9, dismissed: 5 }) });
export const DRAFT = campaign({ id: '11111111-0000-4000-8000-000000000003', name: 'Draft announcement', status: 'draft' });
export const GIFT_DRAFT = campaign({ id: '11111111-0000-4000-8000-000000000004', name: 'Gift draft', kind: 'gift', status: 'draft', giftCredits: 2, maxRecipients: 10, segment: { id: builtinId(1), name: 'x', builtinId: 'trial_used_up_unpaid' } });
export const PAUSED = campaign({ id: '11111111-0000-4000-8000-000000000005', name: 'Paused one', status: 'paused', segment: { id: CUSTOM_ID, name: 'Cairo orthodontists', builtinId: null }, endsAt: '2026-12-31T00:00:00.000Z' });
export const GIFT_ENDED = campaign({
  id: '11111111-0000-4000-8000-000000000006',
  name: 'Gift ended',
  kind: 'gift',
  status: 'ended',
  giftCredits: 1,
  maxRecipients: 10,
  stats: stats({ delivered: 7, seen: 7, clicked: 2, dismissed: 1, gifted: 7, giftTotal: 7000 }),
});
export const GIFT_LIVE = campaign({ id: '11111111-0000-4000-8000-000000000007', name: 'Gift live', kind: 'gift', status: 'active', giftCredits: 1, maxRecipients: 10, stats: stats({ delivered: 1, gifted: 1, giftTotal: 1000 }) });

export const CAMPAIGNS: CampaignsResponse = { items: [LIVE, DRAFT, GIFT_DRAFT, PAUSED, GIFT_ENDED, GIFT_LIVE], pricePerCase: 1000 };

/* ------------------------------ email ------------------------------ */

export const EMAIL_CONTENT = {
  subjectEn: 'New features',
  subjectAr: 'مميزات جديدة',
  bodyEn: 'Hello Doctor\n\nSee what is new',
  bodyAr: 'مرحبا دكتور\n\nتعرف على الجديد',
  button: { labelEn: 'Open', labelAr: 'افتح', url: 'https://app.example.com/new' },
};
const emailNumbers = (over: Partial<NonNullable<CampaignDto['email']>> = {}): NonNullable<CampaignDto['email']> => ({ sent: 0, failed: 0, pending: 0, unsubscribedAfter: 0, paidWithin7d: 0, ...over });

export const emailCampaign = (over: Partial<CampaignDto> = {}): CampaignDto =>
  campaign({ id: '22222222-0000-4000-8000-000000000001', kind: 'email', name: 'Spring tips', status: 'draft', content: EMAIL_CONTENT, email: emailNumbers(), ...over });

export const EMAIL_DRAFT = emailCampaign();
export const EMAIL_LIVE = emailCampaign({ id: '22222222-0000-4000-8000-000000000002', name: 'Live email', status: 'active', email: emailNumbers({ sent: 40, failed: 2 }) });

export const EMAIL_SETTINGS_OFF = { emailEnabled: false, emailBatchSize: 20, emailDailyCeiling: 90, emailPostalLine: 'CaseCapture, 1 Nile Street, Cairo', emailReplyTo: '' };
export const EMAIL_STATUS_OFF: EmailStatusResponse = { settings: EMAIL_SETTINGS_OFF, mailReady: false, sentLast24h: 0, canEdit: true };
export const EMAIL_STATUS_ON: EmailStatusResponse = { settings: { ...EMAIL_SETTINGS_OFF, emailEnabled: true }, mailReady: true, sentLast24h: 12, canEdit: true };

export const emailStats = (over: Partial<EmailStats> = {}): EmailStats => ({
  sent: 40,
  failed: 2,
  retryable: 2,
  pending: 0,
  remaining: 30,
  eligible: 72,
  unsubscribedAfter: 3,
  paidWithin7d: 5,
  sentLast24h: 42,
  dailyCeiling: 90,
  ...over,
});
