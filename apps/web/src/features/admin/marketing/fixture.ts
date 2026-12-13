import { MARKETING_CHANNELS, type AdminMarketingResponse, type MarketingChannel, type MarketingChannelRow, type MarketingCostRow, type MarketingSeriesPoint } from '@casecapture/shared';

/**
 * Made-up Marketing answers for the tests. "Now" is Wednesday 14 October 2026, 12:00 UTC; the range is 3 months from 1 August.
 * `marketingData()` is a healthy beta in week 4 (60 new dentists, 11 paying, the beta started 21 September). `thinData()` is a brand-new account with almost nothing in it.
 */
export const MARKETING_NOW = Date.UTC(2026, 9, 14, 12, 0, 0);

const channelRow = (channel: MarketingChannel, signedUp: number, extra: Partial<MarketingChannelRow> = {}): MarketingChannelRow => ({
  channel,
  signedUp,
  firstCase: Math.round(signedUp * 0.7),
  exported: Math.round(signedUp * 0.5),
  paid: 0,
  paid30: 0,
  active30: Math.round(signedUp * 0.6),
  money: 0,
  ...extra,
});

const counts = (over: Partial<Record<MarketingChannel, number>> = {}): Record<MarketingChannel, number> => ({ share: 0, file: 0, invite: 0, team: 0, portfolio: 0, direct: 0, ...over });

const weeklySeries = (): MarketingSeriesPoint[] => {
  const mondays = ['2026-07-27', '2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12'];
  return mondays.map((key, i) => ({ key, counts: counts(i < 4 ? { direct: 1 } : { share: Math.floor(i / 2), file: i % 3, invite: i % 2, team: i > 8 ? 1 : 0, portfolio: i > 9 ? 1 : 0, direct: 1 }) }));
};

const monthlySeries = (): MarketingSeriesPoint[] => [
  { key: '2026-05', counts: counts() },
  { key: '2026-06', counts: counts({ direct: 2 }) },
  { key: '2026-07', counts: counts({ direct: 3, file: 1 }) },
  { key: '2026-08', counts: counts({ direct: 4, file: 2, share: 1 }) },
  { key: '2026-09', counts: counts({ share: 9, file: 6, invite: 5, team: 2, direct: 5 }) },
  { key: '2026-10', counts: counts({ share: 12, file: 5, invite: 6, team: 3, portfolio: 2, direct: 4 }) },
];

export function marketingData(over: Partial<AdminMarketingResponse> = {}): AdminMarketingResponse {
  const channels: MarketingChannelRow[] = [
    channelRow('share', 22, { firstCase: 18, exported: 14, paid: 5, paid30: 4, active30: 15, money: 140_000 }),
    channelRow('file', 13, { firstCase: 9, exported: 7, paid: 2, paid30: 2, active30: 7, money: 56_000 }),
    channelRow('invite', 11, { firstCase: 8, exported: 6, paid: 2, paid30: 1, active30: 7, money: 40_000 }),
    channelRow('team', 5, { firstCase: 4, exported: 3, paid: 1, paid30: 1, active30: 4, money: 20_000 }),
    channelRow('portfolio', 2, { firstCase: 1, exported: 1, paid: 0, paid30: 0, active30: 1, money: 0 }),
    channelRow('direct', 7, { firstCase: 3, exported: 2, paid: 1, paid30: 0, active30: 3, money: 15_000 }),
  ];
  const cost: MarketingCostRow[] = [
    { channel: 'share', spend: 30_000, newPaying: 5, money: 140_000 },
    { channel: 'file', spend: 0, newPaying: 2, money: 56_000 },
    { channel: 'invite', spend: 20_000, newPaying: 2, money: 40_000 },
    { channel: 'team', spend: 0, newPaying: 1, money: 20_000 },
    { channel: 'portfolio', spend: 10_000, newPaying: 0, money: 0 },
    { channel: 'direct', spend: 120_000, newPaying: 1, money: 15_000 },
  ];
  return {
    months: 3,
    since: '2026-08-01',
    computedAt: new Date(MARKETING_NOW).toISOString(),
    totals: { dentists: 64, newDentists: 60 },
    channels,
    weekly: weeklySeries(),
    monthly: monthlySeries(),
    viral: { newDentists: 60, brought: 24, sponsors: 8, baseDentists: 4 },
    cost: { channels: cost, untaggedSpend: 25_000, skipped: 0, newPaying: 11, money: 271_000 },
    plan: {
      tasks: [
        { id: 'journeys_tested', doneAt: '2026-09-18T10:00:00.000Z' },
        { id: 'bugs_fixed', doneAt: '2026-09-19T10:00:00.000Z' },
        { id: 'phone_list_green', doneAt: '2026-09-20T10:00:00.000Z' },
        { id: 'list_30_50', doneAt: '2026-09-28T10:00:00.000Z' },
      ],
      betaStart: '2026-09-21',
      weeklyExportTarget: 40,
      payingAllTime: 12,
      payingSinceBeta: 11,
      exportsWeekly: [3, 4, 6, 8, 10, 12, 14, 18, 22, 27, 33, 12].map((count, i) => ({ key: weeklySeries()[i]!.key, count })),
    },
    content: {
      email: { campaigns: 2, sent: 80, failed: 3 },
      whatsapp: { campaigns: 1, contacted: 25 },
      inApp: { campaigns: 3, delivered: 120, seen: 90, clicked: 18 },
      share: { linksCreated: 70, linksOpened: 52, visits: 140, uniqueVisitors: 110, medianSeconds: 48, scrollBuckets: { under25: 30, under50: 30, under75: 40, over75: 40 }, ctaSignup: 20, ctaSignupEnd: 8, ctaSignupNudge: 4, ctaLogin: 3, ctaForward: 9, signedUp: 14, firstCase: 10, paid: 4 },
      portfolios: { published: 6, newInRange: 6, opensSoFar: 85 },
      features: [
        { feature: 'share_link', uses: 70, dentists: 20 },
        { feature: 'share_link_whatsapp', uses: 30, dentists: 12 },
        { feature: 'team_share', uses: 9, dentists: 4 },
        { feature: 'team_invite', uses: 11, dentists: 4 },
        { feature: 'patient_page_send', uses: 14, dentists: 6 },
        { feature: 'portfolio_publish', uses: 6, dentists: 6 },
        { feature: 'portfolio_link_copy', uses: 10, dentists: 5 },
        { feature: 'case_video_made', uses: 18, dentists: 9 },
        { feature: 'case_video_shared', uses: 12, dentists: 7 },
        { feature: 'sample_case_open', uses: 40, dentists: 30 },
        { feature: 'sample_case_export', uses: 8, dentists: 8 },
      ],
    },
    ...over,
  };
}

/** A new account: almost nothing yet. */
export function thinData(): AdminMarketingResponse {
  const base = marketingData();
  const zeroCounts = MARKETING_CHANNELS.map((channel) => ({ channel, signedUp: 0, firstCase: 0, exported: 0, paid: 0, paid30: 0, active30: 0, money: 0 }));
  return {
    ...base,
    totals: { dentists: 3, newDentists: 3 },
    channels: zeroCounts.map((c) => (c.channel === 'direct' ? { ...c, signedUp: 3, firstCase: 1 } : c)),
    weekly: base.weekly.map((w) => ({ key: w.key, counts: counts() })),
    monthly: base.monthly.map((w) => ({ key: w.key, counts: counts() })),
    viral: { newDentists: 3, brought: 0, sponsors: 0, baseDentists: 0 },
    cost: { channels: MARKETING_CHANNELS.map((channel) => ({ channel, spend: 0, newPaying: 0, money: 0 })), untaggedSpend: 0, skipped: 0, newPaying: 0, money: 0 },
    plan: { tasks: [], betaStart: null, weeklyExportTarget: null, payingAllTime: 0, payingSinceBeta: null, exportsWeekly: base.plan.exportsWeekly.map((w) => ({ key: w.key, count: 0 })) },
    content: {
      email: { campaigns: 0, sent: 0, failed: 0 },
      whatsapp: { campaigns: 0, contacted: 0 },
      inApp: { campaigns: 0, delivered: 0, seen: 0, clicked: 0 },
      share: { ...base.content.share, linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaSignupEnd: 0, ctaSignupNudge: 0, ctaLogin: 0, ctaForward: 0, signedUp: 0, firstCase: 0, paid: 0 },
      portfolios: { published: 0, newInRange: 0, opensSoFar: 0 },
      features: base.content.features.map((f) => ({ feature: f.feature, uses: 0, dentists: 0 })),
    },
  };
}
