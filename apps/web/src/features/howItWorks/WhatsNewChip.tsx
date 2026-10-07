import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sparkles, X } from 'lucide-react';
import { kvGet } from '@/storage/db';
import { useSettings } from '@/app/stores';
import { SEEN_STORY_VERSION_KEY, storyVersionFor, whatsNewDecision, whatsNewSceneFor } from './logic';
import { useStoryFlags } from './storyFlags';
import { markWhatsNewSeen } from './autoShow';
import { trackFeature } from '@/features/sync/caseEvents';

/**
 * The one-time "See what's new" chip under the Home box: a quiet pill that opens the story at the scenes added since the dentist last watched it
 * (see `whatsNewSceneFor`: scene 22 after version 4, 18 after version 3, 14 after version 2, 10 after version 1; scene 22 and version 5 only exist while the
 * Team cases switch is on, see `storyVersionFor`). It shows once per story version, only to a dentist who is past the first-run story and has worked with a case (see
 * `whatsNewDecision`). Tapping it, or its small close button, marks this version as seen on this device, and it is gone for good.
 * `caseCount` is the number of cases on the device (null while the list is still loading).
 */
export function WhatsNewChip({ caseCount }: { caseCount: number | null }) {
  const { t } = useTranslation();
  const version = storyVersionFor(useStoryFlags());
  const settingsLoaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  // undefined while the device note is being read: the chip waits instead of flashing.
  const seen = useLiveQuery(() => kvGet<unknown>(SEEN_STORY_VERSION_KEY, 0), [], undefined);
  // Hidden at once on a tap or a close, without waiting for the note to be written.
  const [gone, setGone] = useState(false);
  const seenVersion = seen === undefined ? null : typeof seen === 'number' ? seen : 0;
  if (gone || !whatsNewDecision({ settingsLoaded, onboarded, caseCount, seenVersion }, version)) return null;

  const dismiss = () => {
    setGone(true);
    void markWhatsNewSeen();
  };
  return (
    <div data-testid="whats-new" className="mt-3 flex h-11 w-fit max-w-full items-center rounded-full border border-line bg-surface text-ink-2 shadow-sm">
      <Link
        to={`/how-it-works?scene=${whatsNewSceneFor(seenVersion, version)}`}
        onClick={() => {
          void trackFeature('how_it_works_whats_new');
          dismiss();
        }}
        className="inline-flex h-full min-w-0 items-center gap-2 rounded-full ps-4 pe-2 text-[14px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-2"
      >
        <Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />
        <span className="truncate">{t('howItWorks.whatsNew')}</span>
      </Link>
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
