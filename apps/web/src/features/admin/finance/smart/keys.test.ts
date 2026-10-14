// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOTICE_FACT_IDS } from './NoticePanel';
import { financeSmart } from '@/i18n/console/financeSmart';

/** Every sentence the smart Finance parts ask for exists, in English and in Arabic (a missing one would show as a raw key on the owner's screen). */

const DIR = __dirname;
const read = (f: string) => readFileSync(join(DIR, f), 'utf8');
const PLURAL = /_(zero|one|two|few|many|other)$/;

const has = (tree: unknown, path: string): boolean => {
  let cur: unknown = tree;
  const parts = path.split('.');
  for (let i = 0; i < parts.length; i += 1) {
    if (typeof cur !== 'object' || cur === null) return false;
    const o = cur as Record<string, unknown>;
    const last = i === parts.length - 1;
    const part = parts[i]!;
    if (part in o) {
      cur = o[part];
      continue;
    }
    if (last && Object.keys(o).some((k) => k.startsWith(`${part}_`) && PLURAL.test(k) && k.slice(0, -(k.length - k.lastIndexOf('_'))) === part)) return true;
    return false;
  }
  return typeof cur === 'string';
};

/** The literal keys in a source file: `t('console.finance.smart.x')`, `${P}.x` and the `k('x')` helpers with their prefix. */
function keysIn(file: string, helperPrefix?: string): string[] {
  const src = read(file);
  const out = new Set<string>();
  for (const m of src.matchAll(/['"`]console\.finance\.smart\.([A-Za-z0-9_.]+)['"`]/g)) out.add(m[1]!);
  for (const m of src.matchAll(/\$\{P\}\.([A-Za-z0-9_.]+)`/g)) out.add(m[1]!);
  if (helperPrefix) for (const m of src.matchAll(/\bk\('([A-Za-z0-9_.]+)'/g)) out.add(`${helperPrefix}${m[1]!}`);
  return [...out].filter((k) => !k.endsWith('.') && !k.includes('$'));
}

const FILES: [string, string?][] = [['ApprovalsPanel.tsx'], ['DecisionsTab.tsx'], ['EconomicsTab.tsx', 'econ.'], ['ForecastTab.tsx'], ['GoalsTab.tsx', 'goals.'], ['NoticePanel.tsx'], ['ScenarioDialog.tsx'], ['common.tsx'], ['text.ts'], ['ForecastChart.tsx']];

// the keys written with a computed part, spelled out
const DYNAMIC = [
  ...['proposed', 'scheduled', 'applied', 'cancelled', 'rejected', 'undone'].map((s) => `status.${s}`),
  ...['same_cases', 'plan_price', 'plan_cases', 'trial_cost', 'unknown'].map((s) => `effectNote.${s}`),
  ...NOTICE_FACT_IDS.flatMap((id) => [`fact.${id}`, `factWarn.${id}`]),
  ...['reached', 'on_track', 'behind', 'far_behind', 'no_date', 'few', 'no_rate'].map((s) => `goals.status.${s}`),
  ...['paying_dentists', 'keep_per_100', 'profit_month'].flatMap((k) => [`goals.addKind.${k}`, `goals.form.${k}`, `goals.form.${k}Hint`]),
  ...['paying_dentists', 'keep_per_100'].map((k) => `goals.form.target.${k}`),
  ...['cost_per_active', 'cost_to_win'].flatMap((a) => ['title', 'body', 'action'].map((k) => `alerts.${a}.${k}`)),
  ...['income_falling', 'rise_soon'].flatMap((a) => ['title', 'body', 'action'].map((k) => `alerts.${a}.${k}`)),
  ...['measured', 'trend'].map((s) => `forecast.source.${s}`),
  ...['income3', 'expenses3', 'walletIncome3', 'feeRate', 'neededIncome', 'factor', 'planPrice', 'casesUsed', 'perCaseNow', 'walletPerCase', 'targetShare', 'planTarget', 'trialAccounts', 'trialFinished', 'trialFinishedPaid', 'trialOthersPaid'].map((s) => `sums.${s}`),
  ...['overview', 'decisions', 'economics', 'forecast', 'goals'].map((s) => `tabs.${s}`),
  ...['scenario_invalid', 'name_required', 'name_too_long'].map((s) => `scenario.err.${s}`),
  'goals.heading',
  'forecast.chartLabelAlready',
  'econ.stayFew',
  'econ.stayNobody',
];

describe('the words of the smart Finance parts', () => {
  const used = new Set<string>(DYNAMIC);
  for (const [file, prefix] of FILES) for (const k of keysIn(file, prefix)) used.add(k);
  // the page itself and the price helper
  const page = readFileSync(join(DIR, '..', '..', 'pages', 'Finance.tsx'), 'utf8');
  for (const m of page.matchAll(/console\.finance\.smart\.([A-Za-z0-9_.]+)/g)) if (!m[1]!.endsWith('.') && !m[1]!.includes('$')) used.add(m[1]!);

  it('finds the keys it checks (so the test cannot pass by finding none)', () => {
    expect(used.size).toBeGreaterThan(150);
    expect(used.has('approvals.approve')).toBe(true);
    expect(used.has('goals.line.pace')).toBe(true);
    expect(used.has('econ.cac.hint')).toBe(true);
  });

  for (const lang of ['en', 'ar'] as const) {
    it(`every key is written in ${lang === 'en' ? 'English' : 'Arabic'}`, () => {
      const missing = [...used].filter((k) => !has(financeSmart[lang], k)).sort();
      expect(missing).toEqual([]);
    });
  }

  it('Arabic plural keys carry all six forms', () => {
    const missing: string[] = [];
    const walk = (o: Record<string, unknown>, prefix: string) => {
      const bases = new Map<string, Set<string>>();
      for (const [k, v] of Object.entries(o)) {
        if (v && typeof v === 'object') walk(v as Record<string, unknown>, prefix ? `${prefix}.${k}` : k);
        else if (PLURAL.test(k)) {
          const base = k.replace(PLURAL, '');
          (bases.get(base) ?? bases.set(base, new Set()).get(base)!).add(k.slice(base.length + 1));
        }
      }
      for (const [base, have] of bases) for (const c of ['zero', 'one', 'two', 'few', 'many', 'other']) if (!have.has(c)) missing.push(`${prefix}.${base}_${c}`);
    };
    walk(financeSmart.ar as unknown as Record<string, unknown>, '');
    expect(missing).toEqual([]);
  });

  it('no sentence of the smart parts uses an em dash (plain words only)', () => {
    const flat = JSON.stringify(financeSmart);
    expect(flat.includes('—')).toBe(false);
  });
});
