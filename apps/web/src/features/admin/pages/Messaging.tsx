import * as Tabs from '@radix-ui/react-tabs';
import { useTranslation } from 'react-i18next';
import { PageHeader, cx } from '@/ui/primitives';
import { useAdmin } from '../access';
import { CampaignEditor } from '../messaging/CampaignEditor';
import { CampaignsTab } from '../messaging/CampaignsTab';
import { SegmentsTab } from '../messaging/SegmentsTab';
import { useUrlState } from '../ui/useUrlState';

/**
 * Owner Console "Messaging": campaigns (in-app banners and pop-ups, and gifts) and the segments they go to.
 * The address bar keeps the state: `?tab=segments`, `?campaign=new` / `?campaign=<id>` (the form), `?segment=<id or Insights opportunity id>`
 * (the form with that audience chosen: the Insights page links here), and the campaign filters.
 */
export default function Messaging() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const isOwner = useAdmin((s) => s.me?.role === 'owner');
  const [q, patch] = useUrlState({ tab: 'campaigns', campaign: '', segment: '', status: 'all', kind: '' });
  const tab = q.tab === 'segments' ? 'segments' : 'campaigns';
  // A bare `?segment=` (from the Insights page) opens the new-campaign form with that audience.
  const editing = q.campaign || (q.segment ? 'new' : '');

  if (editing) {
    return (
      <CampaignEditor
        key={editing}
        id={editing === 'new' ? null : editing}
        prefillSegment={q.segment}
        lang={lang}
        isOwner={isOwner}
        onClose={() => patch({ campaign: '', segment: '' })}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('console.messaging.title')} subtitle={t('console.messaging.subtitle')} />
      <Tabs.Root value={tab} onValueChange={(v) => patch({ tab: v })}>
        <Tabs.List aria-label={t('console.messaging.title')} className="mb-5 flex gap-1 border-b border-line">
          {(['campaigns', 'segments'] as const).map((id) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className={cx(
                'relative inline-flex h-11 items-center px-4 text-[14px] font-semibold text-ink-3 transition-colors duration-150 hover:text-ink data-[state=active]:text-ink',
                'after:absolute after:inset-x-2 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-accent',
              )}
            >
              {t(`console.messaging.tab.${id}`)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="campaigns" className="outline-none">
          <CampaignsTab lang={lang} isOwner={isOwner} status={q.status} kind={q.kind} onFilter={patch} onOpen={(id) => patch({ campaign: id })} onNew={() => patch({ campaign: 'new' })} />
        </Tabs.Content>
        <Tabs.Content value="segments" className="outline-none">
          <SegmentsTab lang={lang} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
