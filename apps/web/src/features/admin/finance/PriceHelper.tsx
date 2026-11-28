import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import type { FinanceCurrency, FinanceMonthDto } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { egpToPiasters, formatNumber, piastersToEgp } from '../format';
import { formatMoney } from '../financeLogic';
import { calcPrice, priceSentence, seedPriceHelper, sliderBounds, type PriceInputs, type PriceReal } from '../priceHelper';
import { Section } from '../ui/Section';
import { Callout } from '../ui/States';
import { AmountInput } from './AmountInput';

function Slider({ label, value, min, max, step, text, onChange }: { label: string; value: number; min: number; max: number; step: number; text: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[13.5px] font-semibold text-ink-2">
          {label}
        </label>
        <output htmlFor={id} className="text-[14px] font-bold text-ink tnum">
          {text}
        </output>
      </div>
      {/* 44 px tall so a thumb can be grabbed on a phone; the visible track is the browser's own */}
      <input id={id} type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-full cursor-pointer accent-accent" />
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line py-2 text-[13.5px] first:border-t-0">
      <span className="text-ink-2">{label}</span>
      <span className={cx('text-ink tnum', strong ? 'font-bold' : 'font-semibold')}>{value}</span>
    </div>
  );
}

/**
 * The price helper: sliders that start from the real month (price per case, cases per dentist, paying dentists, cost per active dentist) and show
 * what a month would then look like. A pure calculation in the browser: nothing is saved or sent. The page gives it a new `key` when the real
 * numbers change, so it starts over from them.
 */
export function PriceHelper({ month, currency, lang, real }: { month: FinanceMonthDto; currency: FinanceCurrency; lang: string; real: PriceReal | null }) {
  const { t } = useTranslation();
  const seed = useMemo(() => seedPriceHelper(month, currency, real), [month, currency, real]);
  const [inputs, setInputs] = useState<PriceInputs | null>(seed?.inputs ?? null);
  const [costText, setCostText] = useState(seed ? piastersToEgp(seed.inputs.costPerActive) : '');

  const title = t('console.finance.helper.title');
  if (!seed || !inputs) {
    return (
      <Section title={title} description={t('console.finance.helper.subtitle')}>
        <div data-finance="price-helper">
          <Callout tone="warn">{t('console.finance.helper.noRate')}</Callout>
        </div>
      </Section>
    );
  }

  const bounds = sliderBounds(seed.inputs, currency);
  const money = (v: number) => formatMoney(v, currency, lang);
  const n = (v: number) => formatNumber(v, lang);
  const costParsed = egpToPiasters(costText);
  const live: PriceInputs = { ...inputs, costPerActive: costParsed ?? 0 };
  const result = calcPrice(live, seed.base);
  const sentence = priceSentence(result, live, seed.base);
  const set = (patch: Partial<PriceInputs>) => setInputs((cur) => (cur ? { ...cur, ...patch } : cur));
  const reset = () => {
    setInputs(seed.inputs);
    setCostText(piastersToEgp(seed.inputs.costPerActive));
  };

  return (
    <Section
      title={title}
      description={t('console.finance.helper.subtitle')}
      actions={
        <Button variant="ghost" className="min-h-11" icon={<RotateCcw className="size-4" aria-hidden />} onClick={reset}>
          {t('console.finance.helper.reset')}
        </Button>
      }
    >
      <div data-finance="price-helper" className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {!seed.fromRealNumbers && <Callout>{t('console.finance.helper.example')}</Callout>}
          {!seed.fromSavedPrice && <Callout tone="warn">{t('console.finance.helper.noSaved', { price: money(seed.inputs.pricePerCase) })}</Callout>}
          {seed.reference && (
            <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[13px] leading-relaxed text-ink-2" data-finance="price-reference">
              {t('console.finance.helper.startsFrom', { price: money(seed.reference.pricePerCase) })}{' '}
              {seed.reference.plan
                ? seed.reference.plan.casesPerMonth && seed.reference.plan.perCase !== null
                  ? t('console.finance.helper.planLine', { name: lang === 'ar' ? seed.reference.plan.nameAr : seed.reference.plan.nameEn, price: money(seed.reference.plan.priceMonthly), cases: n(seed.reference.plan.casesPerMonth), perCase: money(seed.reference.plan.perCase) })
                  : t('console.finance.helper.planUnlimited', { name: lang === 'ar' ? seed.reference.plan.nameAr : seed.reference.plan.nameEn, price: money(seed.reference.plan.priceMonthly) })
                : t('console.finance.helper.noPlan')}
            </p>
          )}
          <Slider label={t('console.finance.helper.price')} value={inputs.pricePerCase} {...bounds.price} text={money(inputs.pricePerCase)} onChange={(v) => set({ pricePerCase: v })} />
          <Slider label={t('console.finance.helper.cases')} value={inputs.casesPerDentist} {...bounds.cases} text={new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { maximumFractionDigits: 1 }).format(inputs.casesPerDentist)} onChange={(v) => set({ casesPerDentist: v })} />
          <Slider label={t('console.finance.helper.paying')} value={inputs.payingDentists} {...bounds.paying} text={n(inputs.payingDentists)} onChange={(v) => set({ payingDentists: v })} />
          <AmountInput
            id="helper-cost"
            label={t('console.finance.helper.cost')}
            value={costText}
            onChange={setCostText}
            unit={currency}
            error={costText.trim() !== '' && costParsed === null ? t('console.money.invalid') : undefined}
            hint={t('console.finance.helper.costHint')}
            className="max-w-xs"
          />
        </div>

        <div role="group" aria-label={t('console.finance.helper.result')} aria-live="polite" className="rounded-2xl bg-surface-2 p-4 sm:p-5" data-finance="price-result">
          <p className="text-[13px] font-semibold text-ink-3">{t('console.finance.helper.profit')}</p>
          <p className={cx('mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] tnum', result.profit < 0 ? 'text-danger' : 'text-ok')} data-result="profit">
            {money(result.profit)}
          </p>
          <p className="mt-1.5 text-[13px] text-ink-3">{result.keepPer100 === null ? t('console.finance.helper.keepNone') : t('console.finance.helper.keep', { amount: money(Math.round(result.keepPer100 * 100)) })}</p>
          <div className="mt-3">
            <Row label={t('console.finance.helper.income')} value={money(result.income)} />
            <Row label={t('console.finance.helper.expenses')} value={money(result.expenses)} />
            <Row label={t('console.finance.helper.caseCosts')} value={money(result.costPerCase)} />
            <Row label={t('console.finance.helper.caseLeaves')} value={money(result.leftPerCase)} />
            <Row
              label={t('console.finance.helper.breakEven')}
              value={result.breakEvenDentists === null ? t('console.finance.helper.breakEvenNone') : t('console.finance.helper.breakEvenValue', { count: result.breakEvenDentists, n: n(result.breakEvenDentists) })}
              strong
            />
          </div>
          <p className="mt-3 rounded-xl bg-surface px-3 py-2.5 text-[13px] leading-relaxed text-ink-2" data-result="sentence">
            <strong className="text-accent-text">{t('console.finance.helper.plain')}</strong>{' '}
            {sentence.kind === 'same' && t('console.finance.helper.same')}
            {sentence.kind === 'more' && t('console.finance.helper.more', { amount: money(sentence.amount) })}
            {sentence.kind === 'less' &&
              t('console.finance.helper.less', { amount: money(sentence.amount) }) +
                (sentence.moreDentists === null ? t('console.finance.helper.lessNone') : sentence.moreDentists > 0 ? t('console.finance.helper.lessMore', { count: sentence.moreDentists, n: n(sentence.moreDentists) }) : '')}
          </p>
        </div>
      </div>
    </Section>
  );
}
