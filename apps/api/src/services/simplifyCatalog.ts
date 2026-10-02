import { sql } from 'drizzle-orm';
import { DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { MONTHLY_PLAN } from '../db/seed.js';

/**
 * ONE-OFF, IDEMPOTENT: turns an existing catalogue into the two simple tracks (owner decision).
 *   - plan `monthly` (100 EGP, 15 cases, no yearly price) is created, or updated when it exists;
 *   - every other plan and every pack is SOFT-removed (`removed_at` set, `active` 0): history, receipts and the plan of a
 *     dentist who is subscribed right now stay intact, so current subscribers keep their plan until it ends;
 *   - the credits settings get the new defaults (10 EGP per case, no bonus tiers, minimum 50 EGP, suggested 50/100/200 EGP);
 *     the other credits fields (on/off switch, reuse guard) are kept.
 * Plain SQL (also valid on Cloudflare D1), so the same statements run locally and through `wrangler d1 execute --file`.
 * Running it again changes nothing.
 */

const q = (v: string): string => `'${v.replace(/'/g, "''")}'`;

export function simplifyCatalogStatements(now: number): string[] {
  const m = MONTHLY_PLAN;
  const patch = `'$.pricePerCase', ${DEFAULT_CREDITS_SETTINGS.pricePerCase}, '$.tiers', json('[]'), '$.minTopup', ${DEFAULT_CREDITS_SETTINGS.minTopup}, '$.topupAmounts', json(${q(JSON.stringify(DEFAULT_CREDITS_SETTINGS.topupAmounts))})`;
  return [
    // 1. The Monthly plan: create it, or bring an existing one to 100 EGP / 15 cases (a no-op when it already is).
    `INSERT INTO plans (id, code, name_en, name_ar, desc_en, desc_ar, price_monthly, price_yearly, cases_per_month, features, badge, sort, active, removed_at, created_at, updated_at)
VALUES (${q(crypto.randomUUID())}, ${q(m.code)}, ${q(m.nameEn)}, ${q(m.nameAr)}, ${q(m.descEn)}, ${q(m.descAr)}, ${m.priceMonthly}, 0, ${m.casesPerMonth}, ${q(JSON.stringify(m.features))}, NULL, 1, 1, NULL, ${now}, ${now})
ON CONFLICT(code) DO UPDATE SET price_monthly = ${m.priceMonthly}, price_yearly = 0, cases_per_month = ${m.casesPerMonth}, sort = 1, active = 1, removed_at = NULL, updated_at = ${now}
WHERE plans.price_monthly <> ${m.priceMonthly} OR plans.price_yearly <> 0 OR plans.cases_per_month IS NOT ${m.casesPerMonth} OR plans.sort <> 1 OR plans.active <> 1 OR plans.removed_at IS NOT NULL;`,
    // 2. Every other plan and every pack: soft-remove.
    `UPDATE plans SET removed_at = ${now}, active = 0, updated_at = ${now} WHERE code <> ${q(m.code)} AND removed_at IS NULL;`,
    `UPDATE packs SET removed_at = ${now}, active = 0, updated_at = ${now} WHERE removed_at IS NULL;`,
    // 3. Credits settings: new defaults over what is stored (the other fields are kept).
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('credits', ${q(JSON.stringify(DEFAULT_CREDITS_SETTINGS))}, ${now})
ON CONFLICT(key) DO UPDATE SET value = json_set(app_settings.value, ${patch}), updated_at = ${now}
WHERE app_settings.value <> json_set(app_settings.value, ${patch});`,
  ];
}

/** Run the simplification against a database (local file or in-memory). */
export async function applySimplifyCatalog(db: Db, now: number): Promise<void> {
  for (const statement of simplifyCatalogStatements(now)) await db.run(sql.raw(statement));
}
