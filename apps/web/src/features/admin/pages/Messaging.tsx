import * as Tabs from '@radix-ui/react-tabs';
import { useTranslation } from 'react-i18next';
import { PageHeader, cx } from '@/ui/primitives';
import { useAdmin } from '../access';
import { AutopilotTab } from '../messaging/AutopilotTab';
import { CampaignEditor } from '../messaging/CampaignEditor';
import { CampaignRoute } from '../messaging/CampaignRoute';
import { EmailCampaignEditor } from '../messaging/EmailCampaignEditor';
import { EmailTab } from '../messaging/EmailTab';
import { CampaignsTab } from '../messaging/CampaignsTab';
import { SegmentsTab } from '../messaging/SegmentsTab';
import { WhatsappTab } from '../messaging/WhatsappTab';
import { NoAccess } from '../ui/States';
import { useUrlState } from '../ui/useUrlState';
import { canUseWhatsapp } from '../whatsappLogic';

const TABS = ['campaigns', 'email', 'autopilot', 'segments', 'whatsapp'] as const;
type TabId = (typeof TABS)[number];

/**
 * Owner Console "Messaging": campaigns (in-app banners and pop-ups, gifts, and email), the Email settings (the global switch), Autopilot (standing rules), the segments they go to, and
 * WhatsApp lists (people to message by hand). The address bar keeps the state: `?tab=`, `?campaign=new` / `?campaign=new-email` / `?campaign=<id>` (the form of its kind),
 * `?segment=<id or Insights opportunity id>` (the form with that audience chosen: the Insights page links here), `?list=<id>` (a WhatsApp
 * list) and the campaign filters.
 */
export default function Messaging() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const isOwner = useAdmin((s) => s.me?.role === 'owner');
  const permissions = useAdmin((s) => s.me?.permissions);
  const canWhatsapp = canUseWhatsapp(permissions);
  const [q, patch] = useUrlState({ tab: 'campaigns', campaign: '', segment: '', status: 'all', kind: '', list: '' });
  const tab: TabId = (TABS as readonly string[]).includes(q.tab) ? (q.tab as TabId) : 'campaigns';
  // A bare `?segment=` (from the Insights page) opens the new-campaign form with that audience.
  const editing = q.campaign || (q.segment ? 'new' : '');

  if (editing === 'new-email') {
    return <EmailCampaignEditor key="new-email" id={null} lang={lang} onClose={() => patch({ campaign: '' })} />;
  }
  if (q.campaign && q.campaign !== 'new') {
    return <CampaignRoute key={editing} id={editing} lang={lang} isOwner={isOwner} onClose={() => patch({ campaign: '' })} />;
  }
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

  const visible = TABS.filter((id) => id !== 'whatsapp' || canWhatsapp);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('console.messaging.title')} subtitle={t('console.messaging.subtitle')} />
      <Tabs.Root value={tab} onValueChange={(v) => patch({ tab: v })}>
        <Tabs.List aria-label={t('console.messaging.title')} className="scroll-thin mb-5 flex gap-1 overflow-x-auto border-b border-line">
          {visible.map((id) => (
            <Tabs.Trigger
              key={id}
              value={id}
              className={cx(
                'relative inline-flex h-11 shrink-0 items-center whitespace-nowrap px-4 text-[14px] font-semibold text-ink-3 transition-colors duration-150 hover:text-ink data-[state=active]:text-ink',
                'after:absolute after:inset-x-2 after:bottom-[-1px] after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-accent',
              )}
            >
              {t(`console.messaging.tab.${id}`)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="campaigns" className="outline-none">
          <CampaignsTab lang={lang} isOwner={isOwner} status={q.status} kind={q.kind} onFilter={patch} onOpen={(id) => patch({ campaign: id })} onNew={() => patch({ campaign: 'new' })} onNewEmail={() => patch({ campaign: 'new-email' })} />
        </Tabs.Content>
        <Tabs.Content value="email" className="outline-none">
          <EmailTab lang={lang} isOwner={isOwner} onNewEmail={() => patch({ campaign: 'new-email' })} />
        </Tabs.Content>
        <Tabs.Content value="autopilot" className="outline-none">
          <AutopilotTab lang={lang} isOwner={isOwner} canWhatsapp={canWhatsapp} />
        </Tabs.Content>
        <Tabs.Content value="segments" className="outline-none">
          <SegmentsTab lang={lang} />
        </Tabs.Content>
        <Tabs.Content value="whatsapp" className="outline-none">
          {canWhatsapp ? <WhatsappTab lang={lang} listParam={q.list} onListChange={(id) => patch({ list: id })} /> : <NoAccess />}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
