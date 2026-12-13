import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../format';
import { continueShare, journeySteps, lostAt, ratio, signupSourceItems } from '../insightsLogic';
import { Section } from '../ui/Section';
import { scopeRange, type RangeSec } from './common';
import { JourneyHundred } from './JourneyHundred';
import { JourneyRiver } from './JourneyRiver';
import { JourneySteps } from './JourneySteps';
import { JOURNEY_KEY, JOURNEY_VIEWS, toggleView, usePersistedList, type JourneyView } from './storage';

/** The colours of the "where they came from" bar and its list (the list also writes every number, so colour is never the only signal). */
const SOURCE_COLOURS = { share: 'var(--chart-1)', file: 'var(--chart-2)', invite: 'var(--chart-3)', portfolio: 'var(--ok-fill)', direct: 'var(--border-strong)' } as const;

function SourcesStrip({ data, lang }: { data: RangeSec['data']; lang: string }) {
  const { t } = useTranslation();
  const registered = data.funnel.steps[0]?.count ?? 0;
  if (registered === 0) return null;
  const items = signupSourceItems(data.signupSources, registered);
  return (
    <div data-sources className="mt-6 border-t border-line pt-4">
      <h3 className="m-0 text-[13.5px] font-semibold text-ink-2">{t('console.insights.sources.title')}</h3>
      <div aria-hidden="true" className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-3">
        {items
          .filter((i) => i.count > 0)
          .map((i) => (
            <span key={i.id} style={{ width: `${(i.count / registered) * 100}%`, background: SOURCE_COLOURS[i.id] }} />
          ))}
      </div>
      <ul className="m-0 mt-3 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,11.5rem),1fr))] gap-x-6 gap-y-2 p-0">
        {items.map((i) => (
          <li key={i.id} data-source={i.id} className="flex items-baseline gap-2 text-[13px] text-ink-2">
            <span className="size-2.5 shrink-0 translate-y-px rounded-full" style={{ background: SOURCE_COLOURS[i.id] }} aria-hidden />
            <span className="min-w-0 flex-1">{t(`console.insights.sources.${i.id}`)}</span>
            <span className="font-bold text-ink tnum">{formatNumber(i.count, lang)}</span>
            <span className="text-ink-3 tnum">{i.share === null ? '—' : formatPercent(i.share * 100, lang)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The funnel as the story of one new dentist, drawn up to three ways. The choice is kept in this browser. */
export function Journey({ data, lang, rangeText, rtl }: RangeSec & { rtl: boolean }) {
  const { t } = useTranslation();
  const uid = useId();
  const [saved, setViews] = usePersistedList<JourneyView>(JOURNEY_KEY, JOURNEY_VIEWS, ['steps']);
  const views = saved.length > 0 ? saved : (['steps'] as JourneyView[]); // a saved list with nothing usable in it
  const steps = journeySteps(data);
  const registered = steps[0]!.count;
  const pct = (share: number | null) => (share === null ? '—' : formatPercent(share * 100, lang));
  const title = t('console.insights.journey.title');

  return (
    <Section title={title} description={t('console.insights.journey.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      {registered === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.insights.chart.noData')}</p>
      ) : (
        <>
          <div role="group" aria-labelledby={`${uid}-show`} className="mb-4 flex flex-wrap items-center gap-2">
            <span id={`${uid}-show`} className="me-1 text-[13px] font-semibold text-ink-3">
              {t('console.insights.journey.showAs')}
            </span>
            {JOURNEY_VIEWS.map((view) => {
              const on = views.includes(view);
              return (
                <button
                  key={view}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setViews(toggleView(views, view))}
                  className={cx(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-[13.5px] font-semibold transition-colors duration-150',
                    on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                  )}
                >
                  {on && <Check className="size-4" aria-hidden />}
                  {t(`console.insights.journey.view.${view}`)}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-8">
            {views.includes('steps') && <JourneySteps steps={steps} lang={lang} />}
            {views.includes('hundred') && <JourneyHundred steps={steps} lang={lang} />}
            {views.includes('river') && <JourneyRiver steps={steps} lang={lang} rtl={rtl} />}
          </div>
          {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
          <div className="sr-only">
          <table className="sr-only">
            <caption>{t('console.insights.journey.table.caption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('console.insights.journey.table.step')}</th>
                <th scope="col">{t('console.insights.journey.table.dentists')}</th>
                <th scope="col">{t('console.insights.journey.table.ofAll')}</th>
                <th scope="col">{t('console.insights.journey.table.ofPrevious')}</th>
                <th scope="col">{t('console.insights.journey.table.lost')}</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((step, i) => (
                <tr key={step.id}>
                  <th scope="row">{t(`console.insights.funnel.${step.id}`)}</th>
                  <td>{formatNumber(step.count, lang)}</td>
                  <td>{pct(ratio(step.count, registered))}</td>
                  <td>{i === 0 ? '—' : pct(continueShare(steps, i))}</td>
                  <td>{i === 0 ? '—' : formatNumber(lostAt(steps, i), lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <SourcesStrip data={data} lang={lang} />
        </>
      )}
    </Section>
  );
}
