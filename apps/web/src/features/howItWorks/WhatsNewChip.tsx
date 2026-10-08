import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, X } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { WhatsNewDialog } from '@/features/whatsNew/WhatsNewDialog';
import { unseenEntryIds } from '@/features/whatsNew/logic';
import { markEntriesSeen, useSeenEntry } from '@/features/whatsNew/seen';
import { whatsNewDecision, whatsNewScenes } from './logic';
import { useStoryFlags } from './storyFlags';
import { useSeenStory } from './seenStory';
import { markWhatsNewSeen } from './autoShow';

/**
 * The "See what's new" chip under the Home box: a quiet pill that opens the "What's new" sheet (the dated list of improvements, with a button that plays exactly the story
 * scenes the dentist has not seen: see `WhatsNewDialog` and `whatsNewScenes`). It shows when there is something new, that is scenes of the story the dentist has not seen
 * (for them: Team cases only counts while the switch is on) or lines of the list they have not opened, and only to a dentist who is past the first-run story and has worked
 * with a case (see `whatsNewDecision`). Opening the sheet marks the lines as seen; the story is marked as seen when its playlist is played, or when the small close
 * button dismisses the chip (that marks both). Closing the sheet hides the chip for this visit; the scenes stay on offer until they are played or dismissed.
 * `caseCount` is the number of cases on the device (null while the list is still loading).
 */
export function WhatsNewChip({ caseCount }: { caseCount: number | null }) {
  const { t } = useTranslation();
  const flags = useStoryFlags();
  const settingsLoaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  // Both are null / undefined while the device notes are being read: the chip waits instead of flashing.
  const seenStory = useSeenStory();
  const seenEntry = useSeenEntry();
  // Hidden at once on a close, without waiting for the notes to be written.
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  const unseenScenes = seenStory === null ? null : whatsNewScenes(seenStory.version, flags, seenStory.team).length;
  const unseenEntries = seenEntry === undefined ? null : unseenEntryIds(seenEntry, flags.teams).length;
  // While the sheet is open the chip stays (opening it marks the lines seen, which would otherwise make the sheet vanish under the dentist's eyes).
  const show = open || (!gone && whatsNewDecision({ settingsLoaded, onboarded, caseCount, unseenScenes, unseenEntries }));
  if (!show) return null;

  const dismiss = () => {
    setGone(true);
    void markWhatsNewSeen();
    void markEntriesSeen();
  };
  return (
    <>
      <div data-testid="whats-new" className="mt-3 flex h-11 w-fit max-w-full items-center rounded-full border border-line bg-surface text-ink-2 shadow-sm">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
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
      <WhatsNewDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setGone(true);
        }}
      />
    </>
  );
}
