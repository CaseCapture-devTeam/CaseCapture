import type { TFunction } from 'i18next';
import {
  DEFAULT_TIME_ZONE,
  defaultNotice,
  formatDateOnly,
  formatInstant,
  type FinanceFactsPlan,
  type FinanceProposalDto,
  type NoticeContext,
  type PlanValue,
  type ProposalCreateInput,
  type ProposalKind,
  type ProposalValue,
  type TrialValue,
  type PricePerCaseValue,
} from '@casecapture/shared';
import { dateText } from '@/lib/dates';
import { formatNumber } from '../../format';
import { formatMoney, formatMoneyRound } from '../../financeLogic';
import type { PlanDecision, PriceDecision, SumLine, TrialDecision } from '../../financeSmart';

/** The words of the smart Finance parts that are built from numbers. Each takes the translate function and the language, so the same text can be written in English and Arabic (a stored reason carries both). */

const P = 'console.finance.smart';

/**
 * A day for something that HAPPENED or STARTS at an instant ("21 Oct 2026"): the day on the owner's own calendar (the device's time zone, summer time included), never
 * the UTC day. A change of price starts at 00:00 in Egypt, so its start reads the same for every Egyptian dentist (see {@link startDayText}).
 */
export function formatDay(ms: number | string, lang: string): string {
  return dateText(ms, lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The day a change of price starts, on Egypt's calendar (the prices are for Egypt). */
export function startDayText(ms: number | string, lang: string): string {
  return formatInstant(typeof ms === 'string' ? Date.parse(ms) : ms, lang, DEFAULT_TIME_ZONE, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A date-only value (`2026-10-21`, e.g. "by this date"): printed as it is, never shifted. */
export function formatDayOnly(day: string, lang: string): string {
  return formatDateOnly(day, lang, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const egp = (minor: number, lang: string): string => formatMoney(minor, 'EGP', lang);
/** An amount with two decimals when it has pounds and piasters ("EGP 3.90"). */
export const egp2 = (minor: number, lang: string): string => formatMoney(Math.round(minor), 'EGP', lang);
/** Whole pounds, for an estimate (an estimate has no piasters). */
export const egpRound = (minor: number, lang: string): string => formatMoneyRound(minor, 'EGP', lang);

export function planName(plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[], code: string, lang: string): string {
  const p = plans.find((x) => x.code === code);
  return p ? (lang === 'ar' ? p.nameAr || p.nameEn : p.nameEn) : code;
}

/** The short line of a value: "EGP 6 a case", "EGP 180 a month, 40 cases", "5 free cases". */
export function valueText(t: TFunction, lang: string, kind: ProposalKind, v: ProposalValue): string {
  if (kind === 'price_per_case') return t(`${P}.value.perCase`, { amount: egp((v as PricePerCaseValue).pricePerCase, lang) });
  if (kind === 'trial_cases') return t(`${P}.value.freeCases`, { count: (v as TrialValue).cases, n: formatNumber((v as TrialValue).cases, lang) });
  const p = v as PlanValue;
  const cases = p.casesPerMonth === null ? t(`${P}.value.unlimited`) : t(`${P}.value.casesMonth`, { count: p.casesPerMonth, n: formatNumber(p.casesPerMonth, lang) });
  return t(`${P}.value.planLine`, { price: egp(p.priceMonthly, lang), cases });
}

export function proposalTitle(t: TFunction, lang: string, p: Pick<FinanceProposalDto, 'kind' | 'after'>, plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[]): string {
  if (p.kind === 'price_per_case') return t(`${P}.title.price`);
  if (p.kind === 'trial_cases') return t(`${P}.title.trial`);
  return t(`${P}.title.plan`, { name: planName(plans, (p.after as PlanValue).code, lang) });
}

/** "EGP 5 to EGP 6" for the list line of a proposal. */
export function changeLine(t: TFunction, lang: string, p: Pick<FinanceProposalDto, 'kind' | 'before' | 'after'>): string {
  return t(`${P}.changeLine`, { from: valueText(t, lang, p.kind, p.before), to: valueText(t, lang, p.kind, p.after) });
}

/** What the default notice (and its checklist) need to know about a proposal and the day it starts. */
export function noticeContextOf(p: Pick<FinanceProposalDto, 'kind' | 'direction' | 'before' | 'after'>, startsAt: number, plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[]): NoticeContext {
  const code = p.kind === 'plan' ? (p.after as PlanValue).code : null;
  const plan = code ? plans.find((x) => x.code === code) : undefined;
  return { kind: p.kind, direction: p.direction, before: p.before, after: p.after, startsAt, ...(plan ? { plan: { nameEn: plan.nameEn, nameAr: plan.nameAr } } : {}) };
}

export const defaultNoticeFor = (p: Pick<FinanceProposalDto, 'kind' | 'direction' | 'before' | 'after'>, startsAt: number, plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[]) => defaultNotice(noticeContextOf(p, startsAt, plans));

// ---------------------------------------------------------------- the three decision cards

export interface DecisionTexts {
  reading: string;
  /** The suggested number as a big figure and the small line under it; null when nothing is suggested. */
  number: { big: string; note: string } | null;
  why: string;
  effect: string | null;
  /** One line per figure behind the suggestion (the "sums"). */
  sums: { label: string; value: string }[];
}

const sumValue = (s: SumLine, lang: string): string =>
  s.kind === 'money' || s.kind === 'money2' ? egp2(s.value, lang) : s.kind === 'percent' ? `${formatNumber(s.value, lang)}%` : s.kind === 'times' ? `× ${formatNumber(s.value, lang)}` : formatNumber(s.value, lang);

const sumsOf = (t: TFunction, lang: string, sums: readonly SumLine[]) => sums.map((s) => ({ label: t(`${P}.sums.${s.id}`), value: sumValue(s, lang) }));

export function priceTexts(t: TFunction, lang: string, d: PriceDecision): DecisionTexts {
  const n = (v: number | null) => formatNumber(Math.round(v ?? 0), lang);
  const sums = sumsOf(t, lang, d.sums);
  if (d.status === 'ready') {
    return {
      reading: t(`${P}.price.ready`, { current: egp(d.current, lang), keepNow: n(d.keepNow), suggested: egp(d.suggested!, lang), keepAfter: n(d.keepAfter) }),
      number: { big: egp(d.suggested!, lang), note: t(`${P}.price.note`, { current: egp(d.current, lang) }) },
      why:
        t(`${P}.price.why`, { target: n(d.targetKeep), ten: n(d.keepIfTenLeave) }) + (d.costPerCase !== null ? ` ${t(`${P}.price.whyCost`, { cost: egp2(d.costPerCase, lang) })}` : ''),
      effect: d.effect?.incomeMonthly != null ? t(`${P}.price.effect`, { amount: egpRound(d.effect.incomeMonthly, lang) }) : null,
      sums,
    };
  }
  const reading =
    d.status === 'no_goal'
      ? t(`${P}.price.noGoal`, { keepNow: n(d.keepNow) })
      : d.status === 'already'
        ? t(`${P}.price.already`, { keepNow: n(d.keepNow), target: n(d.targetKeep) })
        : d.status === 'too_big'
          ? t(`${P}.price.tooBig`, { target: n(d.targetKeep), factor: formatNumber(d.neededFactor ?? 0, lang) })
          : t(`${P}.price.few`);
  return { reading, number: null, why: '', effect: null, sums };
}

export function planTexts(t: TFunction, lang: string, d: PlanDecision, plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[]): DecisionTexts {
  const sums = sumsOf(t, lang, d.sums);
  const name = d.plan ? planName(plans, d.plan.code, lang) : '';
  if (d.status === 'few' || !d.plan) return { reading: t(`${P}.plan.few`), number: null, why: '', effect: null, sums };
  const common = { count: d.plan.subscribers, n: formatNumber(d.plan.subscribers, lang), plan: name, price: egp(d.plan.priceMonthly, lang), used: formatNumber(d.casesUsed ?? 0, lang), perCase: egp2(d.perCaseNow ?? 0, lang), wallet: egp2(d.walletPerCase, lang) };
  if (d.status === 'fine') return { reading: t(`${P}.plan.fine`, common), number: null, why: '', effect: null, sums };
  return {
    reading: t(`${P}.plan.ready`, common),
    number: { big: egp(d.suggested!.priceMonthly, lang), note: t(`${P}.plan.note`, { current: egp(d.plan.priceMonthly, lang), perCase: egp2(d.perCaseAfter ?? 0, lang) }) },
    why: t(`${P}.plan.why`, { share: formatNumber(90, lang), price: egp(d.suggested!.priceMonthly, lang), wallet: egp2(d.walletPerCase, lang) }),
    effect: d.effect?.incomeMonthly != null ? t(d.effect.incomeMonthly >= 0 ? `${P}.plan.effectUp` : `${P}.plan.effectDown`, { amount: egpRound(Math.abs(d.effect.incomeMonthly), lang) }) : null,
    sums,
  };
}

export function trialTexts(t: TFunction, lang: string, d: TrialDecision): DecisionTexts {
  const n = (v: number | null) => formatNumber(Math.round(v ?? 0), lang);
  const sums = sumsOf(t, lang, d.sums);
  const common = { cases: n(d.current), finished: n(d.finishedPaidPer100), others: n(d.othersPaidPer100), accounts: n(d.accounts) };
  if (d.status === 'ready') {
    return {
      reading: t(`${P}.trial.ready`, common),
      number: { big: t(`${P}.value.freeCases`, { count: d.suggested!, n: n(d.suggested) }), note: t(`${P}.trial.note`, { current: n(d.current) }) },
      why: t(`${P}.trial.why`, { cost: egpRound(Math.abs(d.effect?.profitMonthly ?? 0), lang) }),
      effect: d.effect?.profitMonthly != null ? t(`${P}.trial.effect`, { amount: egpRound(Math.abs(d.effect.profitMonthly), lang) }) : null,
      sums,
    };
  }
  return { reading: d.status === 'no_gain' ? t(`${P}.trial.noGain`, common) : t(`${P}.trial.few`, { accounts: n(d.accounts) }), number: null, why: '', effect: null, sums };
}

/** The request body that proposes a decision's suggestion, with the reason written in both languages. */
export function proposalBody(
  fixed: (lng: 'en' | 'ar') => { t: TFunction; lang: 'en' | 'ar' },
  d: PriceDecision | PlanDecision | TrialDecision,
  plans: readonly Pick<FinanceFactsPlan, 'code' | 'nameEn' | 'nameAr'>[],
): ProposalCreateInput | null {
  const make = (lng: 'en' | 'ar'): string => {
    const { t, lang } = fixed(lng);
    const texts = d.kind === 'price_per_case' ? priceTexts(t, lang, d) : d.kind === 'plan' ? planTexts(t, lang, d, plans) : trialTexts(t, lang, d);
    return [texts.reading, texts.why].filter(Boolean).join(' ').slice(0, 500);
  };
  const reason = { en: make('en'), ar: make('ar') };
  if (d.kind === 'price_per_case') return d.suggested === null ? null : { kind: 'price_per_case', after: { pricePerCase: d.suggested }, reason, effect: d.effect };
  if (d.kind === 'plan') return d.suggested === null ? null : { kind: 'plan', after: d.suggested, reason, effect: d.effect };
  return d.suggested === null ? null : { kind: 'trial_cases', after: { cases: d.suggested }, reason, effect: d.effect };
}
