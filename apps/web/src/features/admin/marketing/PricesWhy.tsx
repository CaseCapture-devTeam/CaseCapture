import { useTranslation } from 'react-i18next';
import { CalendarCheck, CreditCard, GraduationCap, Hash, Lightbulb, Search, Smartphone, TrendingUp, type LucideIcon } from 'lucide-react';
import { Section } from '../ui/Section';

const WHY: { id: string; icon: LucideIcon }[] = [
  { id: 'pay', icon: Smartphone },
  { id: 'card', icon: CreditCard },
  { id: 'year', icon: CalendarCheck },
  { id: 'round', icon: Hash },
  { id: 'student', icon: GraduationCap },
  { id: 'unknown', icon: Search },
];

/** Section 6a: how Egypt pays and why the prices are what they are, in short plain lines. */
export function PricesWhy() {
  const { t } = useTranslation();
  return (
    <Section title={t('console.marketing.prices.why.title')} description={t('console.marketing.prices.why.subtitle')}>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0" data-marketing="why">
        {WHY.map(({ id, icon: Icon }) => (
          <li key={id} data-why={id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
              <Icon className="size-4" aria-hidden />
            </span>
            <p className="m-0 min-w-0 text-[14px] leading-relaxed text-ink-2">{t(`console.marketing.prices.why.items.${id}`)}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const GUIDE: { id: string; icon: LucideIcon }[] = [
  { id: 'live', icon: TrendingUp },
  { id: 'research', icon: Lightbulb },
  { id: 'change', icon: Hash },
  { id: 'learn', icon: Search },
];

/** Section 6b: how to read the tab and when to change a price (the same look as the reading guide of the other tabs). */
export function PricesGuide() {
  const { t } = useTranslation();
  return (
    <Section title={t('console.marketing.prices.guide.title')} description={t('console.marketing.prices.guide.subtitle')}>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0" data-marketing="prices-guide">
        {GUIDE.map(({ id, icon: Icon }) => (
          <li key={id} data-reading={`prices-${id}`} className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="m-0 text-[14.5px] font-bold text-ink">{t(`console.marketing.prices.guide.items.${id}.title`)}</p>
              <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-ink-2">{t(`console.marketing.prices.guide.items.${id}.body`)}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
