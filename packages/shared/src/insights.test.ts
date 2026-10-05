import { describe, expect, it } from 'vitest';
import { DEVICE_TYPES, FEATURES, INSIGHT_RANGES, OPPORTUNITY_IDS, adminInsightsResponseSchema, shareFunnelSchema, classifyDevice, insightsQuerySchema, isOpportunityId } from './index.js';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidPhone: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidTablet: 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

describe('classifyDevice', () => {
  it('tells the seven kinds apart', () => {
    expect(classifyDevice(UA.iphone)).toBe('iphone');
    expect(classifyDevice(UA.ipad)).toBe('ipad');
    expect(classifyDevice(UA.androidPhone)).toBe('android_phone');
    expect(classifyDevice(UA.androidTablet)).toBe('android_tablet');
    expect(classifyDevice(UA.windows)).toBe('windows');
    expect(classifyDevice(UA.mac)).toBe('mac');
    expect(classifyDevice(UA.linux)).toBe('other');
  });

  it('never throws on empty input', () => {
    expect(classifyDevice(null)).toBe('other');
    expect(classifyDevice(undefined)).toBe('other');
    expect(classifyDevice('')).toBe('other');
    expect(DEVICE_TYPES).toContain(classifyDevice('curl/8.0'));
  });
});

describe('insights request and ids', () => {
  it('accepts only the three ranges, 30 by default', () => {
    expect(insightsQuerySchema.parse({}).range).toBe(30);
    for (const r of INSIGHT_RANGES) expect(insightsQuerySchema.parse({ range: String(r) }).range).toBe(r);
    expect(insightsQuerySchema.safeParse({ range: '7' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ range: 'abc' }).success).toBe(false);
    expect(insightsQuerySchema.parse({ refresh: '1' }).refresh).toBe('1');
  });

  it('knows the six opportunity ids', () => {
    expect(OPPORTUNITY_IDS).toHaveLength(6);
    expect(isOpportunityId('quiet_14d')).toBe(true);
    expect(isOpportunityId('nope')).toBe(false);
  });

  it('the response schema is exported', () => {
    expect(adminInsightsResponseSchema.safeParse({}).success).toBe(false);
  });

  it('describes the share funnel and the feature adoption (with the previous range)', () => {
    const funnel = { linksCreated: 2, linksOpened: 2, visits: 3, uniqueVisitors: 3, medianSeconds: 40, scrollBuckets: { under25: 1, under50: 0, under75: 1, over75: 1 }, ctaSignup: 1, ctaLogin: 0, signedUp: 1, firstCase: 1, paid: 1 };
    expect(shareFunnelSchema.safeParse(funnel).success).toBe(true);
    expect(shareFunnelSchema.safeParse({ ...funnel, visits: -1 }).success).toBe(false);
    expect(shareFunnelSchema.safeParse({ ...funnel, medianSeconds: undefined }).success).toBe(false);
    expect(FEATURES).toContain('share_link_open');
  });
});
