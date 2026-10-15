import { sql } from 'drizzle-orm';
import { DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { EGYPT_PLANS } from '../db/seed.js';

/**
 * ONE-OFF, IDEMPOTENT: brings an existing catalogue to the Egypt price list (owner decision 2026-10-15).
 *   - plans `basic` (150 EGP, 10 cases, yearly 1,500 EGP) and `pro` (300 EGP, 25 cases, yearly 3,000 EGP, "popular") are created,
 *     or updated when they exist, and made active;
 *   - every other plan (the old `monthly`) is ARCHIVED, exactly what the console's Archive button does (`active` 0, restorable):
 *     history, receipts and the plan of a dentist who is subscribed right now stay intact, so current subscribers keep their plan until it ends;
 *   - every pack is soft-removed (`removed_at` set, `active` 0);
 *   - the credits settings get the new defaults (20 EGP per case, minimum 100 EGP, suggested 100/200/500 EGP, +50 EGP on a 500 EGP recharge);
 *     the other credits fields (on/off switch, reuse guard) are kept.
 * Plain SQL (also valid on Cloudflare D1), so the same statements run locally and through `wrangler d1 execute --file`.
 * Running it again changes nothing.
 */

const q = (v: string): string => `'${v.replace(/'/g, "''")}'`;

type EgyptPlan = (typeof EGYPT_PLANS)[number];

function upsertPlan(p: EgyptPlan, now: number): string {
  const badge = p.badge === null ? 'NULL' : q(p.badge);
  const features = q(JSON.stringify(p.features));
  const same = `plans.name_en = ${q(p.nameEn)} AND plans.name_ar = ${q(p.nameAr)} AND plans.desc_en = ${q(p.descEn)} AND plans.desc_ar = ${q(p.descAr)} AND plans.price_monthly = ${p.priceMonthly} AND plans.price_yearly = ${p.priceYearly} AND plans.cases_per_month IS ${p.casesPerMonth} AND plans.yearly_bonus_cases = ${p.yearlyBonusCases} AND plans.features = ${features} AND plans.badge IS ${badge} AND plans.sort = ${p.sort} AND plans.active = 1 AND plans.removed_at IS NULL`;
  return `INSERT INTO plans (id, code, name_en, name_ar, desc_en, desc_ar, price_monthly, price_yearly, cases_per_month, yearly_bonus_cases, features, badge, sort, active, removed_at, created_at, updated_at)
VALUES (${q(crypto.randomUUID())}, ${q(p.code)}, ${q(p.nameEn)}, ${q(p.nameAr)}, ${q(p.descEn)}, ${q(p.descAr)}, ${p.priceMonthly}, ${p.priceYearly}, ${p.casesPerMonth}, ${p.yearlyBonusCases}, ${features}, ${badge}, ${p.sort}, 1, NULL, ${now}, ${now})
ON CONFLICT(code) DO UPDATE SET name_en = ${q(p.nameEn)}, name_ar = ${q(p.nameAr)}, desc_en = ${q(p.descEn)}, desc_ar = ${q(p.descAr)}, price_monthly = ${p.priceMonthly}, price_yearly = ${p.priceYearly}, cases_per_month = ${p.casesPerMonth}, yearly_bonus_cases = ${p.yearlyBonusCases}, features = ${features}, badge = ${badge}, sort = ${p.sort}, active = 1, removed_at = NULL, updated_at = ${now}
WHERE NOT (${same});`;
}

export function simplifyCatalogStatements(now: number): string[] {
  const codes = EGYPT_PLANS.map((p) => q(p.code)).join(', ');
  const patch = `'$.pricePerCase', ${DEFAULT_CREDITS_SETTINGS.pricePerCase}, '$.tiers', json(${q(JSON.stringify(DEFAULT_CREDITS_SETTINGS.tiers))}), '$.minTopup', ${DEFAULT_CREDITS_SETTINGS.minTopup}, '$.topupAmounts', json(${q(JSON.stringify(DEFAULT_CREDITS_SETTINGS.topupAmounts))})`;
  return [
    // 1. Basic and Pro: create them, or bring existing ones to the Egypt prices (a no-op when they already are).
    ...EGYPT_PLANS.map((p) => upsertPlan(p, now)),
    // 2. Every other plan (the old Monthly): archive, like the console does. Plans already removed for good stay removed.
    `UPDATE plans SET active = 0, updated_at = ${now} WHERE code NOT IN (${codes}) AND removed_at IS NULL AND active = 1;`,
    // 3. Every pack: soft-remove.
    `UPDATE packs SET removed_at = ${now}, active = 0, updated_at = ${now} WHERE removed_at IS NULL;`,
    // 4. Credits settings: new defaults over what is stored (the other fields are kept).
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('credits', ${q(JSON.stringify(DEFAULT_CREDITS_SETTINGS))}, ${now})
ON CONFLICT(key) DO UPDATE SET value = json_set(app_settings.value, ${patch}), updated_at = ${now}
WHERE app_settings.value <> json_set(app_settings.value, ${patch});`,
  ];
}

/** Run the simplification against a database (local file or in-memory). */
export async function applySimplifyCatalog(db: Db, now: number): Promise<void> {
  for (const statement of simplifyCatalogStatements(now)) await db.run(sql.raw(statement));
}
