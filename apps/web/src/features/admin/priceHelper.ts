import { DEFAULT_CREDITS_SETTINGS, type FinanceCurrency, type FinanceMonthDto } from '@casecapture/shared';
import { costPerActiveDentist } from './financeLogic';

/**
 * The Finance "Price helper": a pure what-if calculation. Nothing here is saved or sent anywhere; the page moves the inputs and shows the answer.
 * Money is in minor units (piasters or cents) of the chosen currency, per month.
 */

export interface PriceInputs {
  /** What a dentist pays for one case. */
  pricePerCase: number;
  /** Cases one paying dentist exports in a month. */
  casesPerDentist: number;
  payingDentists: number;
  /** What one active dentist costs on the server in a month. */
  costPerActive: number;
}

/** What stays fixed while the owner moves the sliders. */
export interface PriceBase {
  /** Every expense except the server group (rent for tools, marketing, people, fees…), a month. */
  otherExpenses: number;
  /** Active dentists for every paying dentist (trial users cost server too). 1 when nobody paid. */
  activePerPayer: number;
  /** The month as it really was, to compare with. */
  real: { income: number; expenses: number; profit: number; paying: number };
}

export interface PriceResult {
  income: number;
  expenses: number;
  profit: number;
  /** Profit per 100 of income; null when there is no income. One decimal. */
  keepPer100: number | null;
  activeDentists: number;
  /** One paying dentist's income. */
  perDentistIncome: number;
  /** What one paying dentist leaves after their own server cost: the number that pays the fixed expenses. */
  perDentistLeft: number;
  /** How many paying dentists cover the month's expenses (the same rule as the page's break-even figure: expenses over one dentist's income); null when a dentist brings nothing. */
  breakEvenDentists: number | null;
  /** What each case costs on the server and what it leaves (per case). */
  costPerCase: number;
  leftPerCase: number;
}

export function calcPrice(inputs: PriceInputs, base: PriceBase): PriceResult {
  const paying = Math.max(0, Math.round(inputs.payingDentists));
  const cases = Math.max(0, inputs.casesPerDentist);
  const perDentistIncome = Math.round(inputs.pricePerCase * cases);
  const serverPerPayer = inputs.costPerActive * base.activePerPayer;
  const perDentistLeft = Math.round(perDentistIncome - serverPerPayer);
  const income = perDentistIncome * paying;
  const activeDentists = Math.round(paying * base.activePerPayer);
  const expenses = base.otherExpenses + Math.round(inputs.costPerActive * activeDentists);
  const profit = income - expenses;
  const costPerCase = cases > 0 ? Math.round(serverPerPayer / cases) : 0;
  return {
    income,
    expenses,
    profit,
    keepPer100: income > 0 ? Math.round((profit / income) * 1000) / 10 : null,
    activeDentists,
    perDentistIncome,
    perDentistLeft,
    breakEvenDentists: perDentistIncome > 0 ? Math.ceil(expenses / perDentistIncome) : null,
    costPerCase,
    leftPerCase: inputs.pricePerCase - costPerCase,
  };
}

export type PriceSentence =
  | { kind: 'same' }
  | { kind: 'more'; amount: number }
  | { kind: 'less'; amount: number; moreDentists: number | null };

/**
 * The answer in one plain sentence: the same profit as now, more (by how much), or less (by how much, and how many more paying dentists would
 * bring today's profit back; null when each dentist costs more than they bring, so more dentists cannot help).
 */
export function priceSentence(result: PriceResult, inputs: PriceInputs, base: PriceBase): PriceSentence {
  const diff = result.profit - base.real.profit;
  if (diff === 0) return { kind: 'same' };
  if (diff > 0) return { kind: 'more', amount: diff };
  let moreDentists: number | null = null;
  if (result.perDentistLeft > 0) moreDentists = Math.max(0, Math.ceil((base.real.profit + base.otherExpenses) / result.perDentistLeft) - Math.round(inputs.payingDentists));
  return { kind: 'less', amount: -diff, moreDentists };
}

/** What is really saved in Settings right now (EGP piasters): the wallet price per case and the main plan. Nothing here is a guess. */
export interface PriceReal {
  pricePerCase: number;
  /** The plan the most dentists have, with what it costs and gives; null when no plan exists. */
  plan: { nameEn: string; nameAr: string; priceMonthly: number; casesPerMonth: number | null } | null;
}

export interface PriceSeed {
  inputs: PriceInputs;
  base: PriceBase;
  /** False when the month has no paying dentist: the sliders then start from round example numbers. */
  fromRealNumbers: boolean;
  /** True when the starting price per case is the one saved in Settings (false: the console could not read it and used the default price). */
  fromSavedPrice: boolean;
  /** The saved prices as they are in this currency, for the line that says where the sliders start from. */
  reference: { pricePerCase: number; plan: { nameEn: string; nameAr: string; priceMonthly: number; casesPerMonth: number | null; perCase: number | null } | null } | null;
}

/** What a case costs a dentist in the wallet when the console could not read the saved price (the shared default): only a fallback, and the page says so. */
export const DEFAULT_CASE_PRICE_PIASTERS = DEFAULT_CREDITS_SETTINGS.pricePerCase;
export const MAX_CASES = 60;
const DEFAULT_CASES = 10;
const DEFAULT_PAYING = 10;

/**
 * Start the sliders from the real month and the real saved prices. The price per case is the one saved in Settings (converted at the month's rate for dollars); the cases a
 * dentist takes is what makes the average dentist's real income come out at that price (so the starting income equals the real one). The main plan is shown beside it as
 * what it costs for each case. Returns null for a month that cannot be shown in this currency (no rate).
 */
export function seedPriceHelper(month: FinanceMonthDto, currency: FinanceCurrency, real: PriceReal | null = null): PriceSeed | null {
  if (!month.available) return null;
  const rate = month.rate?.egpPerUsd ?? null;
  if (currency === 'USD' && rate === null) return null;
  const convert = (piasters: number): number => (currency === 'USD' ? Math.max(1, Math.round((piasters * 100) / rate!)) : piasters);
  const saved = real ? real.pricePerCase : DEFAULT_CASE_PRICE_PIASTERS;
  const defaultPrice = convert(saved);
  const costPerActive = costPerActiveDentist(month) ?? 0;
  // Everything that is not the server's per-dentist cost stays fixed; taking it as "real expenses minus cost x active dentists" makes the starting profit equal the real one to the piaster.
  const otherExpenses = Math.max(0, month.expensesTotal - Math.round(costPerActive * month.activeDentists));
  const activePerPayer = month.payingDentists > 0 ? month.activeDentists / month.payingDentists : 1;
  const realMonth = { income: month.incomeTotal, expenses: month.expensesTotal, profit: month.profit, paying: month.payingDentists };
  const base: PriceBase = { otherExpenses, activePerPayer, real: realMonth };
  const plan = real?.plan ?? null;
  const reference: PriceSeed['reference'] = real
    ? {
        pricePerCase: defaultPrice,
        plan: plan ? { nameEn: plan.nameEn, nameAr: plan.nameAr, priceMonthly: convert(plan.priceMonthly), casesPerMonth: plan.casesPerMonth, perCase: plan.casesPerMonth ? Math.round(convert(plan.priceMonthly) / plan.casesPerMonth) : null } : null,
      }
    : null;
  const fromSavedPrice = real !== null;

  if (month.payingDentists > 0 && month.avgIncomePerPayer !== null && month.avgIncomePerPayer > 0) {
    // Not rounded: the starting income is then exactly the real one.
    const cases = Math.max(0.1, month.avgIncomePerPayer / defaultPrice);
    return { inputs: { pricePerCase: defaultPrice, casesPerDentist: cases, payingDentists: month.payingDentists, costPerActive }, base, fromRealNumbers: true, fromSavedPrice, reference };
  }
  return { inputs: { pricePerCase: defaultPrice, casesPerDentist: DEFAULT_CASES, payingDentists: DEFAULT_PAYING, costPerActive }, base, fromRealNumbers: false, fromSavedPrice, reference };
}

export interface SliderBounds {
  price: { min: number; max: number; step: number };
  cases: { min: number; max: number; step: number };
  paying: { min: number; max: number; step: number };
}

const roundUp = (value: number, to: number) => Math.ceil(value / to) * to;

/** Slider ranges that always contain the starting value: the price up to four times it, dentists up to three times, cases up to 60 (or twice). */
export function sliderBounds(seed: PriceInputs, currency: FinanceCurrency): SliderBounds {
  const priceStep = currency === 'USD' ? 5 : 25;
  return {
    price: { min: 0, max: Math.max(roundUp(seed.pricePerCase * 4, priceStep), priceStep * 20), step: priceStep },
    cases: { min: Math.min(1, Math.floor(seed.casesPerDentist)), max: Math.max(MAX_CASES, Math.ceil(seed.casesPerDentist * 2)), step: 1 },
    paying: { min: 0, max: Math.max(roundUp(seed.payingDentists * 3, 10), 50), step: 1 },
  };
}
