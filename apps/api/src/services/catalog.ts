import { and, asc, eq, isNull } from 'drizzle-orm';
import { CURRENCY, type PlanDto, type PlansResponse, type PackDto } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { packs, plans } from '../db/schema.js';
import { parseFeatures, getPaymentInstructions } from './settings.js';
import { getGlobalFeatures } from './consoleSettings.js';
import type { PlanRow } from './subscriptions.js';
import { yearlyOf } from '../lib/billingMath.js';

const PLAN_FALLBACK = { formats: ['pptx', 'pdf', 'html'] as PlanDto['features']['formats'], watermark: false, branding: true, driveBackup: true, templates: true };

/** Read the plan features JSON (formats, watermark, ...plus device limit and priority support); malformed values fall back safely. */
export function planFeaturesOf(plan: PlanRow): PlanDto['features'] {
  const base = parseFeatures(plan.features, PLAN_FALLBACK);
  const raw = (typeof plan.features === 'object' && plan.features !== null ? plan.features : {}) as Record<string, unknown>;
  const maxDevices = typeof raw.maxDevices === 'number' && Number.isInteger(raw.maxDevices) && raw.maxDevices >= 1 ? raw.maxDevices : 1;
  const shareLinks = typeof raw.shareLinks === 'number' && Number.isInteger(raw.shareLinks) && raw.shareLinks >= 1 && raw.shareLinks <= 200 ? raw.shareLinks : undefined;
  return { ...base, maxDevices, prioritySupport: raw.prioritySupport === true, ...(shareLinks !== undefined ? { shareLinks } : {}) };
}

export function toPlanDto(plan: PlanRow): PlanDto {
  return {
    code: plan.code,
    name: { en: plan.nameEn, ar: plan.nameAr },
    description: { en: plan.descEn, ar: plan.descAr },
    priceMonthly: plan.priceMonthly,
    priceYearly: yearlyOf(plan.priceYearly),
    casesPerMonth: plan.casesPerMonth,
    yearlyBonusCases: plan.yearlyBonusCases,
    features: planFeaturesOf(plan),
    badge: plan.badge === 'popular' ? 'popular' : null,
  };
}

/** Active plans and packs plus payment instructions, for the public pricing screen. */
export async function getPlansResponse(db: Db): Promise<PlansResponse> {
  const [planRows, packRows, payment, globalFeatures] = await Promise.all([
    db.select().from(plans).where(and(eq(plans.active, true), isNull(plans.removedAt))).orderBy(asc(plans.sort), asc(plans.code)),
    db.select().from(packs).where(and(eq(packs.active, true), isNull(packs.removedAt))).orderBy(asc(packs.sort), asc(packs.code)),
    getPaymentInstructions(db),
    getGlobalFeatures(db),
  ]);
  const packDtos: PackDto[] = packRows.map((p) => ({ code: p.code, name: { en: p.nameEn, ar: p.nameAr }, cases: p.cases, price: p.price }));
  return { plans: planRows.map(toPlanDto), packs: packDtos, payment, currency: CURRENCY, globalFeatures };
}
