import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, X } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { trackFeature } from '@/features/sync/caseEvents';
import { whatsNewAddress, whatsNewDecision, whatsNewScenes } from './logic';
import { useStoryFlags } from './storyFlags';
import { useSeenStory } from './seenStory';
import { markWhatsNewSeen } from './autoShow';

/**
 * The "See what's new" chip under the Home box: a quiet pill that plays exactly the story scenes the dentist has not seen (see `whatsNewScenes`; for them Team cases only
 * counts while the switch is on). It shows only to a dentist who is past the first-run story and has worked with a case (see `whatsNewDecision`), and only while there
 * are such scenes. A tap marks them as seen and opens the story as the short "What's new" playlist; the small close button dismisses the chip and marks them seen too.
 * `caseCount` is the number of cases on the device (null while the list is still loading).
 */
export function WhatsNewChip({ caseCount }: { caseCount: number | null }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const flags = useStoryFlags();
  const settingsLoaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  // Null while the device notes are being read: the chip waits instead of flashing.
  const seenStory = useSeenStory();
  // Hidden at once on a close, without waiting for the notes to be written.
  const [gone, setGone] = useState(false);
  const unseenScenes = seenStory === null ? null : whatsNewScenes(seenStory.version, flags, seenStory.team).length;
  if (gone || !seenStory || !whatsNewDecision({ settingsLoaded, onboarded, caseCount, unseenScenes })) return null;

  const play = () => {
    void trackFeature('how_it_works_whats_new');
    void markWhatsNewSeen();
    nav(whatsNewAddress(seenStory.version, seenStory.team));
  };
  const dismiss = () => {
    setGone(true);
    void markWhatsNewSeen();
  };
  return (
    <div data-testid="whats-new" className="mt-3 flex h-11 w-fit max-w-full items-center rounded-full border border-line bg-surface text-ink-2 shadow-sm">
      <button
        type="button"
        onClick={play}
        className="inline-flex h-full min-w-0 items-center gap-2 rounded-full ps-4 pe-2 text-[14px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-2"
      >
        <Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />
        <span className="truncate">{t('howItWorks.whatsNew')}</span>
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('howItWorks.whatsNewClose')}
        title={t('howItWorks.whatsNewClose')}
        className="grid size-11 shrink-0 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
