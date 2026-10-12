import type { FinanceCurrency, FinanceMonthDto } from '@casecapture/shared';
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

export interface PriceSeed {
  inputs: PriceInputs;
  base: PriceBase;
  /** False when the month has no paying dentist: the sliders then start from round example numbers. */
  fromRealNumbers: boolean;
}

/** What a case costs a dentist in the wallet today (5 EGP): the starting price when nothing real says otherwise. */
export const DEFAULT_CASE_PRICE_PIASTERS = 500;
export const MAX_CASES = 60;
const DEFAULT_CASES = 10;
const DEFAULT_PAYING = 10;

/**
 * Start the sliders from the real month. The price is the usual wallet price (5 EGP, converted at the month's rate for dollars); the cases a
 * dentist exports is what makes the average dentist's real income come out (so the starting income equals the real one).
 * Returns null for a month that cannot be shown in this currency (no rate).
 */
export function seedPriceHelper(month: FinanceMonthDto, currency: FinanceCurrency): PriceSeed | null {
  if (!month.available) return null;
  let defaultPrice = DEFAULT_CASE_PRICE_PIASTERS;
  if (currency === 'USD') {
    if (!month.rate) return null;
    defaultPrice = Math.max(1, Math.round((DEFAULT_CASE_PRICE_PIASTERS * 100) / month.rate.egpPerUsd));
  }
  const costPerActive = costPerActiveDentist(month) ?? 0;
  // Everything that is not the server's per-dentist cost stays fixed; taking it as "real expenses minus cost x active dentists" makes the starting profit equal the real one to the piaster.
  const otherExpenses = Math.max(0, month.expensesTotal - Math.round(costPerActive * month.activeDentists));
  const activePerPayer = month.payingDentists > 0 ? month.activeDentists / month.payingDentists : 1;
  const real = { income: month.incomeTotal, expenses: month.expensesTotal, profit: month.profit, paying: month.payingDentists };
  const base: PriceBase = { otherExpenses, activePerPayer, real };

  if (month.payingDentists > 0 && month.avgIncomePerPayer !== null && month.avgIncomePerPayer > 0) {
    const cases = Math.min(MAX_CASES, Math.max(1, Math.round(month.avgIncomePerPayer / defaultPrice)));
    return {
      inputs: { pricePerCase: Math.max(1, Math.round(month.avgIncomePerPayer / cases)), casesPerDentist: cases, payingDentists: month.payingDentists, costPerActive },
      base,
      fromRealNumbers: true,
    };
  }
  return { inputs: { pricePerCase: defaultPrice, casesPerDentist: DEFAULT_CASES, payingDentists: DEFAULT_PAYING, costPerActive }, base, fromRealNumbers: false };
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
    cases: { min: 1, max: Math.max(MAX_CASES, seed.casesPerDentist * 2), step: 1 },
    paying: { min: 0, max: Math.max(roundUp(seed.payingDentists * 3, 10), 50), step: 1 },
  };
}
