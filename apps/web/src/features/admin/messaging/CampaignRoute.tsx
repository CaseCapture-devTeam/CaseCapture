import { adminApi } from '../api';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { CampaignEditor } from './CampaignEditor';
import { EmailCampaignEditor } from './EmailCampaignEditor';

/**
 * Opens a campaign that already exists in the form of its own kind: an email has its own form (subject, plain-text body, real email preview and
 * the sending panel), everything else the banner / pop-up / gift form. The campaign is read once here and handed to the form.
 */
export function CampaignRoute({ id, lang, isOwner, onClose }: { id: string; lang: string; isOwner: boolean; onClose: () => void }) {
  const loaded = useLoader(() => adminApi.messaging.campaigns.get(id), [id]);
  if (loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={() => void loaded.reload()} />;
  if (!loaded.data) return <LoadingBlock rows={4} />;
  const campaign = loaded.data;
  return campaign.kind === 'email' ? (
    <EmailCampaignEditor id={id} initial={campaign} lang={lang} onClose={onClose} />
  ) : (
    <CampaignEditor id={id} initial={campaign} prefillSegment="" lang={lang} isOwner={isOwner} onClose={onClose} />
  );
}
