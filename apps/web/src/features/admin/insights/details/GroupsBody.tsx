import { useTranslation } from 'react-i18next';
import { OPPORTUNITY_IDS, type OpportunityId } from '@casecapture/shared';
import { Badge } from '@/ui/primitives';
import { formatNumber } from '../../format';
import { FoldIntro } from '../common';
import { OpportunityButtons } from '../OpportunityActions';

function OpportunityCard({ id, count, permissions, lang }: { id: OpportunityId; count: number; permissions: readonly string[]; lang: string }) {
  const { t } = useTranslation();
  return (
    <li className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-opportunity={id}>
      <h4 className="m-0 text-[14.5px] font-semibold text-ink">{t(`console.insights.opp.${id}.title`)}</h4>
      <p className="m-0 mt-2 text-[26px] font-bold leading-tight tracking-[-0.02em] text-ink tnum">{t('console.insights.unit.dentists', { count, n: formatNumber(count, lang) })}</p>
      <p className="m-0 mt-1.5 text-[13.5px] leading-relaxed text-ink-3">{count === 0 ? t('console.insights.opp.none') : t(`console.insights.opp.${id}.hint`)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <OpportunityButtons id={id} count={count} permissions={permissions} />
      </div>
    </li>
  );
}

/** The six groups of dentists worth a message, counted right now whatever range is chosen. */
export function GroupsBody({ opportunities, lang, permissions }: { opportunities: Array<{ id: OpportunityId; count: number }>; lang: string; permissions: readonly string[] }) {
  const { t } = useTranslation();
  const counts = new Map(opportunities.map((o) => [o.id, o.count]));
  return (
    <>
      <FoldIntro description={t('console.insights.fold.groups.intro')} scope={<Badge>{t('console.insights.section.scopeNow')}</Badge>} />
      <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
        {OPPORTUNITY_IDS.map((id) => (
          <OpportunityCard key={id} id={id} count={counts.get(id) ?? 0} permissions={permissions} lang={lang} />
        ))}
      </ul>
    </>
  );
}
