import { DEFAULT_CREDITS_SETTINGS, type AdminPlanDto, type SettingsResponse } from '@casecapture/shared';

/** The Egypt price list as the console's Settings and Plans answers give it (for the Prices tab tests and pictures). */
const FEATURES = { formats: ['pptx', 'pdf', 'html'] as ('pptx' | 'pdf' | 'html')[], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false };

export const PRICES_PLANS: AdminPlanDto[] = [
  { code: 'basic', name: { en: 'Basic', ar: 'أساسي' }, description: { en: '', ar: '' }, priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, yearlyBonusCases: 0, features: FEATURES, badge: null, sort: 1, active: true, activeSubscribers: 4 },
  { code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, description: { en: '', ar: '' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, yearlyBonusCases: 0, features: FEATURES, badge: 'popular', sort: 2, active: true, activeSubscribers: 2 },
  // an archived plan is not on offer: the tab leaves it out
  { code: 'monthly', name: { en: 'Monthly', ar: 'شهري' }, description: { en: '', ar: '' }, priceMonthly: 10_000, priceYearly: null, casesPerMonth: 15, yearlyBonusCases: 0, features: FEATURES, badge: null, sort: 3, active: false, activeSubscribers: 0 },
] as AdminPlanDto[];

export const PRICES_SETTINGS = { credits: { ...DEFAULT_CREDITS_SETTINGS }, trial: { cases: 3, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true } } } as unknown as SettingsResponse;
