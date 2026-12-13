import { FEATURES } from '../events.js';
import { DEVICE_TYPES, EXPORT_FORMATS, OPPORTUNITY_IDS, type AdminInsightsResponse } from '../insights.js';

/** Realistic answers of GET /v1/admin/insights for the tests of the Insights page and the weekly e-mail (not used by the app; reached as "@casecapture/shared/insightsFixture"). */

const zeroShare = { linksCreated: 0, linksOpened: 0, visits: 0, uniqueVisitors: 0, medianSeconds: 0, scrollBuckets: { under25: 0, under50: 0, under75: 0, over75: 0 }, ctaSignup: 0, ctaSignupEnd: 0, ctaSignupNudge: 0, ctaLogin: 0, ctaForward: 0, signedUp: 0, firstCase: 0, paid: 0 };

/** Nothing has happened: no dentists, no money, no share links. Every group is empty. */
export function emptyInsights(over: Partial<AdminInsightsResponse> = {}): AdminInsightsResponse {
  return {
    range: 30,
    computedAt: new Date().toISOString(),
    fromCache: false,
    totals: { dentists: 0 },
    funnel: {
      steps: (['registered', 'created_case', 'exported', 'paid'] as const).map((id) => ({ id, count: 0, prevCount: 0, ofPrevious: null, ofRegistered: null })),
    },
    retention: { weeks: 12, cohorts: [] },
    revenue: { months: [], totals: { plan: 0, topup: 0, pack: 0, total: 0 } },
    specialties: { items: [], dentistsWithoutSpecialty: 0 },
    formats: EXPORT_FORMATS.map((format) => ({ format, exports: 0 })),
    features: FEATURES.map((feature) => ({ feature, uses: 0, dentists: 0 })),
    featureAdoption: { items: FEATURES.map((feature) => ({ feature, uses: 0, dentists: 0, prevUses: 0, prevDentists: 0 })) },
    shareFunnel: { ...zeroShare, prev: { ...zeroShare } },
    activity: { timezone: 'Africa/Cairo', total: 0, grid: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)), activeDentists: 0, prevActiveDentists: 0 },
    exports: { count: 0, prevCount: 0 },
    signupSources: { share: 0, file: 0, invite: 0, direct: 0, prev: { share: 0, file: 0, invite: 0, direct: 0 } },
    geography: { governorates: [], governoratesUnknown: 0, clinicTypes: [], clinicTypesUnknown: 0 },
    devices: { dentists: 0, items: [] },
    opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: 0 })),
    ...over,
  };
}

const months = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
const plan = [120000, 180000, 240000, 300000, 330000, 420000, 450000, 540000, 600000, 660000, 720000, 780000];
const topup = [20000, 35000, 40000, 50000, 45000, 60000, 70000, 65000, 90000, 95000, 110000, 120000];
const pack = [0, 10000, 10000, 20000, 15000, 25000, 20000, 30000, 30000, 40000, 35000, 50000];

/** Busiest slot: Sunday 21:00 (weekday 6 = Sunday). */
const busyGrid = () => {
  const g = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  g[6]![21] = 18;
  g[6]![20] = 14;
  g[0]![20] = 12;
  g[0]![21] = 15;
  g[2]![13] = 5;
  return g;
};

/**
 * A busy month: 48 new dentists (36 the month before), 31 made a case, 24 exported, 7 paid. Money is up on last month, sharing works,
 * and several groups of dentists are worth a message. Every conclusion of every tone can be read from it.
 */
export function makeInsights(over: Partial<AdminInsightsResponse> = {}): AdminInsightsResponse {
  const counts: Record<string, number> = { trial_used_up_unpaid: 9, plan_ends_7d: 3, credits_would_save_on_monthly: 4, one_credit_left: 5, quiet_14d: 17, never_created_case: 11 };
  const weekly = [1, 0.72, 0.6, 0.52, 0.46, 0.42, 0.4, 0.38, 0.36, 0.35, 0.33, 0.32];
  const sizes = [8, 6, 9, 7, 11, 10, 12, 9, 13, 11, 14, 12];
  const feat: Record<string, [number, number, number, number]> = { before_after: [61, 19, 40, 14], clinical_widget: [48, 17, 35, 12], html_export: [44, 22, 30, 16], share_link: [22, 9, 0, 0] };
  const grid = busyGrid();
  const base: AdminInsightsResponse = {
    range: 30,
    computedAt: new Date().toISOString(),
    fromCache: false,
    totals: { dentists: 212 },
    funnel: {
      steps: [
        { id: 'registered', count: 48, prevCount: 36, ofPrevious: null, ofRegistered: 1 },
        { id: 'created_case', count: 31, prevCount: 21, ofPrevious: 31 / 48, ofRegistered: 31 / 48 },
        { id: 'exported', count: 24, prevCount: 16, ofPrevious: 24 / 31, ofRegistered: 0.5 },
        { id: 'paid', count: 7, prevCount: 4, ofPrevious: 7 / 24, ofRegistered: 7 / 48 },
      ],
    },
    retention: {
      weeks: 12,
      // the first cohort is the oldest: it has had all 12 weeks, the last one only week 0
      cohorts: sizes.map((size, i) => ({
        weekStart: `2026-0${7 + Math.floor(i / 4)}-${String((i % 4) * 7 + 6).padStart(2, '0')}`,
        size,
        active: Array.from({ length: 12 }, (_, k) => (k > 11 - i ? null : Math.round(size * weekly[k]!))),
      })),
    },
    revenue: {
      months: months.map((month, i) => ({ month, plan: plan[i]!, topup: topup[i]!, pack: pack[i]!, total: plan[i]! + topup[i]! + pack[i]! })),
      totals: { plan: plan.reduce((a, b) => a + b, 0), topup: topup.reduce((a, b) => a + b, 0), pack: pack.reduce((a, b) => a + b, 0), total: plan.reduce((a, b) => a + b, 0) + topup.reduce((a, b) => a + b, 0) + pack.reduce((a, b) => a + b, 0) },
    },
    specialties: {
      items: [
        { specialty: 'ortho', dentists: 54, cases: 62, exports: 48 },
        { specialty: 'endo', dentists: 38, cases: 30, exports: 21 },
        { specialty: 'prostho', dentists: 31, cases: 28, exports: 20 },
        { specialty: 'implant', dentists: 22, cases: 25, exports: 22 },
      ],
      dentistsWithoutSpecialty: 21,
    },
    formats: EXPORT_FORMATS.map((format) => ({ format, exports: format === 'pptx' ? 71 : format === 'pdf' ? 58 : 44 })),
    features: FEATURES.map((feature) => ({ feature, uses: feat[feature]?.[0] ?? 0, dentists: feat[feature]?.[1] ?? 0 })),
    featureAdoption: { items: FEATURES.map((feature) => ({ feature, uses: feat[feature]?.[0] ?? 0, dentists: feat[feature]?.[1] ?? 0, prevUses: feat[feature]?.[2] ?? 0, prevDentists: feat[feature]?.[3] ?? 0 })) },
    shareFunnel: {
      linksCreated: 22, linksOpened: 17, visits: 61, uniqueVisitors: 54, medianSeconds: 95, scrollBuckets: { under25: 12, under50: 14, under75: 15, over75: 20 }, ctaSignup: 9, ctaSignupEnd: 4, ctaSignupNudge: 2, ctaLogin: 3, ctaForward: 0, signedUp: 6, firstCase: 4, paid: 1,
      prev: { linksCreated: 9, linksOpened: 6, visits: 19, uniqueVisitors: 17, medianSeconds: 70, scrollBuckets: { under25: 6, under50: 5, under75: 4, over75: 4 }, ctaSignup: 2, ctaSignupEnd: 0, ctaSignupNudge: 0, ctaLogin: 1, ctaForward: 0, signedUp: 1, firstCase: 1, paid: 0 },
    },
    activity: { timezone: 'Africa/Cairo', total: grid.flat().reduce((a, b) => a + b, 0), grid, activeDentists: 96, prevActiveDentists: 80 },
    exports: { count: 173, prevCount: 120 },
    signupSources: { share: 6, file: 9, invite: 12, direct: 21, prev: { share: 1, file: 6, invite: 10, direct: 19 } },
    geography: {
      governorates: [
        { code: 'cairo', dentists: 78 },
        { code: 'giza', dentists: 41 },
        { code: 'alexandria', dentists: 22 },
        { code: 'dakahlia', dentists: 11 },
      ],
      governoratesUnknown: 30,
      clinicTypes: [{ code: 'private', dentists: 131 }, { code: 'hospital', dentists: 24 }],
      clinicTypesUnknown: 38,
    },
    devices: { dentists: 96, items: DEVICE_TYPES.map((type) => ({ type, dentists: { iphone: 41, android_phone: 33, windows: 24, ipad: 7, mac: 5, android_tablet: 3, other: 1 }[type] ?? 0 })) },
    opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: counts[id]! })),
  };
  return { ...base, ...over };
}
