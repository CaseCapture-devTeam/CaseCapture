import { describe, expect, it } from 'vitest';
import { announcementEventSchema, campaignContentSchema, campaignCreateSchema, campaignPatchSchema, campaignProblems, giftCostPiasters, isSafeHttpsUrl } from './campaigns.js';

const CONTENT = { display: 'banner', titleEn: 'Hello', titleAr: 'مرحبا', bodyEn: 'Body', bodyAr: 'نص', dismissible: true };
const create = (over: Record<string, unknown> = {}) => ({ kind: 'announcement', name: 'N', segmentId: null, content: CONTENT, ...over });

describe('links', () => {
  it('allows only plain https addresses', () => {
    expect(isSafeHttpsUrl('https://example.com')).toBe(true);
    expect(isSafeHttpsUrl('https://example.com/a?b=1#c')).toBe(true);
    for (const bad of ['http://example.com', 'javascript:alert(1)', 'data:text/html,hi', '//example.com', '/relative', 'https://', 'https://user:pw@example.com', ' https://example.com', 'ftp://example.com', '', 'https://' + 'a'.repeat(500)]) {
      expect(isSafeHttpsUrl(bad), bad.slice(0, 30)).toBe(false);
    }
  });
});

describe('campaign content', () => {
  it('needs both languages and respects the limits', () => {
    expect(campaignContentSchema.safeParse(CONTENT).success).toBe(true);
    expect(campaignContentSchema.safeParse({ ...CONTENT, titleAr: '' }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, titleEn: 'x'.repeat(81) }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, bodyEn: 'x'.repeat(601) }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, display: 'toast' }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, html: '<b>x</b>' }).success).toBe(false);
  });

  it('buttons: recharge, plans and invite take no address; a link needs an https address and both labels', () => {
    for (const kind of ['recharge', 'plans', 'invite']) {
      expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { kind } }).success).toBe(true);
      expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { kind, labelEn: 'Go', labelAr: 'اذهب' } }).success).toBe(true);
      expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { kind, url: 'https://example.com' } }).success).toBe(false);
    }
    const link = { kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'https://example.com/x' };
    expect(campaignContentSchema.safeParse({ ...CONTENT, cta: link }).success).toBe(true);
    expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { ...link, url: 'javascript:alert(1)' } }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { ...link, labelAr: undefined } }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { kind: 'link', labelEn: 'Open', labelAr: 'افتح' } }).success).toBe(false);
    expect(campaignContentSchema.safeParse({ ...CONTENT, cta: { kind: 'call' } }).success).toBe(false);
  });
});

describe('campaign request bodies', () => {
  it('announcement and gift rules', () => {
    expect(campaignCreateSchema.safeParse(create()).success).toBe(true);
    expect(campaignCreateSchema.safeParse(create({ giftCredits: 1 })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ kind: 'gift', giftCredits: 2, maxRecipients: 50 })).success).toBe(true);
    expect(campaignCreateSchema.safeParse(create({ kind: 'gift', giftCredits: 2 })).success).toBe(false); // a cap is required
    expect(campaignCreateSchema.safeParse(create({ kind: 'gift', giftCredits: 0, maxRecipients: 5 })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ kind: 'gift', giftCredits: 51, maxRecipients: 5 })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ kind: 'email' })).success).toBe(false); // later branches
    expect(campaignCreateSchema.safeParse(create({ maxRecipients: 0 })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ segmentId: 'not-a-uuid' })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ startsAt: 'tomorrow' })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ startsAt: '2030-01-02T00:00:00Z', endsAt: '2030-01-01T00:00:00Z' })).success).toBe(false);
    expect(campaignCreateSchema.safeParse(create({ startsAt: '2030-01-01T00:00:00Z', endsAt: '2030-01-02T00:00:00Z' })).success).toBe(true);
    expect(campaignCreateSchema.safeParse(create({ id: 'x' })).success).toBe(false);
  });

  it('patch can never change the kind and needs a field', () => {
    expect(campaignPatchSchema.safeParse({}).success).toBe(false);
    expect(campaignPatchSchema.safeParse({ kind: 'gift' }).success).toBe(false);
    expect(campaignPatchSchema.safeParse({ name: 'New' }).success).toBe(true);
  });

  it('cross-field problems are reported with the field they belong to', () => {
    expect(campaignProblems({ kind: 'gift', giftCredits: 0, maxRecipients: null, startsAt: null, endsAt: null }).map((p) => p.code)).toEqual(['gift_required', 'cap_required']);
    expect(campaignProblems({ kind: 'announcement', giftCredits: 1, maxRecipients: null, startsAt: null, endsAt: null })).toEqual([{ path: 'giftCredits', code: 'gift_not_allowed' }]);
  });
});

describe('seen / clicked / dismissed', () => {
  it('accepts exactly those three', () => {
    for (const type of ['seen', 'clicked', 'dismissed']) expect(announcementEventSchema.safeParse({ type }).success).toBe(true);
    for (const bad of [{ type: 'liked' }, {}, { type: 'seen', extra: 1 }, 'seen']) expect(announcementEventSchema.safeParse(bad).success).toBe(false);
  });
});

describe('gift cost', () => {
  it('is credits x recipients x price per case, in piasters', () => {
    expect(giftCostPiasters(1, 23, 1000)).toBe(23_000);
    expect(giftCostPiasters(2, 10, 1000)).toBe(20_000);
    expect(giftCostPiasters(0, 10, 1000)).toBe(0);
    expect(giftCostPiasters(-1, 10, 1000)).toBe(0);
  });
});
