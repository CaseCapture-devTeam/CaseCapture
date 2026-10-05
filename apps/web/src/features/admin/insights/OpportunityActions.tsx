import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { OpportunityId } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { OPPORTUNITY_LIST_LINKS, OPPORTUNITY_MESSAGING_ENABLED, isWhatsappOnlyOpportunity, messagingLink } from '../insightsLogic';

export const linkBtn = 'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-[14px] font-semibold transition-colors duration-150';

/**
 * The buttons of one group of dentists: "Message these dentists" (or the WhatsApp list for the two groups the app cannot reach) and
 * "See the list". ONE place, so a group's card and a sentence that points at the group can never offer different things.
 * Shows nothing the person's role may not use, and nothing for an empty group.
 */
export function OpportunityButtons({ id, count, permissions }: { id: OpportunityId; count: number; permissions: readonly string[] }) {
  const { t } = useTranslation();
  const hintId = `${useId()}-soon`;
  const list = OPPORTUNITY_LIST_LINKS[id];
  const canList = !!list && permissions.includes(list.permission);
  const whatsappOnly = isWhatsappOnlyOpportunity(id);
  const canMessage = OPPORTUNITY_MESSAGING_ENABLED && permissions.includes('messaging.send') && (!whatsappOnly || permissions.includes('users.view')) && count > 0;
  return (
    <>
      {canMessage ? (
        <Link to={messagingLink(id)} className={cx(linkBtn, 'bg-accent text-on-accent hover:bg-accent-hover')}>
          {whatsappOnly ? t('console.insights.opp.whatsapp') : t('console.insights.opp.message')}
        </Link>
      ) : !OPPORTUNITY_MESSAGING_ENABLED ? (
        <>
          <Button variant="secondary" disabled className="min-h-11" aria-describedby={hintId}>
            {t('console.insights.opp.message')}
          </Button>
          <span id={hintId} className="text-[12.5px] font-medium text-ink-3" title={t('console.insights.opp.soonHint')}>
            {t('console.insights.opp.soon')}
          </span>
        </>
      ) : null}
      {canList && list && count > 0 && (
        <Link to={list.to} className={cx(linkBtn, 'border border-line text-ink hover:bg-surface-2')}>
          {t('console.insights.opp.seeList')}
        </Link>
      )}
    </>
  );
}
