import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Play } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button } from '@/ui/primitives';
import { trackFeature } from '@/features/sync/caseEvents';
import { scenesFor, whatsNewAddress, whatsNewScenes } from '@/features/howItWorks/logic';
import { useStoryFlags } from '@/features/howItWorks/storyFlags';
import { markWhatsNewSeen } from '@/features/howItWorks/autoShow';
import { useSeenStory } from '@/features/howItWorks/seenStory';
import { WHATS_NEW_ENTRIES } from './entries';
import { groupByMonth, monthLabel, unseenEntryIds, visibleEntries, watchableScene } from './logic';
import { markEntriesSeen, useSeenEntry } from './seen';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * What "Watch the new scenes" does. Without it the dentist is taken to the story (`/how-it-works?since=…`); the story page itself passes a function, because it reads
   * its address once and must be told to switch to the playlist.
   */
  onWatchNews?: (since: number, team: number) => void;
  /** The same for the "Watch" link of a line (`/how-it-works?scene=N`). */
  onWatchScene?: (scene: number) => void;
}

/**
 * The "What's new" sheet: one dated line for every improvement (see entries.ts), grouped under its month in the app language, newest first. The lines the dentist has not
 * opened yet are marked "New" (a dot and the word); opening the sheet marks them all as seen (on this device) but the marks stay for as long as it is open. When there are
 * scenes of the "How it works" story they have not seen, a primary button plays exactly those; a line about a feature with a scene has a small "Watch" link.
 * Lines for shared cases only show with Team cases on. It is an ordinary dialog (a bottom sheet on phones): focus stays inside, Escape closes.
 */
export function WhatsNewDialog({ open, onOpenChange, onWatchNews, onWatchScene }: Props) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const flags = useStoryFlags();
  const scenes = useMemo(() => scenesFor(flags), [flags]);
  const seenEntry = useSeenEntry();
  const seenStory = useSeenStory();

  // Counted once per opening (the same word the chip always counted).
  const counted = useRef(false);
  useEffect(() => {
    if (!open) counted.current = false;
    else if (!counted.current) {
      counted.current = true;
      void trackFeature('how_it_works_whats_new');
    }
  }, [open]);

  // The marks are decided when the sheet opens (once the note is read) and then kept, although opening marks everything as seen.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const taken = useRef(false);
  useEffect(() => {
    if (!open) {
      taken.current = false;
      return;
    }
    if (taken.current || seenEntry === undefined) return;
    taken.current = true;
    setFresh(new Set(unseenEntryIds(seenEntry, flags.teams)));
    void markEntriesSeen();
  }, [open, seenEntry, flags.teams]);

  const newScenes = seenStory ? whatsNewScenes(seenStory.version, flags, seenStory.team) : [];
  const groups = useMemo(() => groupByMonth(visibleEntries(flags.teams, WHATS_NEW_ENTRIES)), [flags.teams]);
  const lang = i18n.language;

  const watchNews = () => {
    if (!seenStory) return;
    void markWhatsNewSeen();
    onOpenChange(false);
    if (onWatchNews) onWatchNews(seenStory.version, seenStory.team);
    else nav(whatsNewAddress(seenStory.version, seenStory.team));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('howItWorks.newsTitle')} description={t('howItWorks.newsIntro')} size="md">
      <div data-testid="whats-new-sheet">
        {newScenes.length > 0 && (
          <Button variant="primary" size="lg" icon={<Play className="size-5 rtl:-scale-x-100" aria-hidden />} onClick={watchNews} data-testid="whats-new-watch-all" className="mt-1 w-full sm:w-auto">
            {t('howItWorks.newsWatchAll')}
          </Button>
        )}
        <div className="mt-4 grid gap-5" role="group" aria-label={t('howItWorks.newsListLabel')}>
          {groups.map((g) => (
            <section key={g.month} aria-labelledby={`news-${g.month}`} data-month={g.month}>
              <h3 id={`news-${g.month}`} className="text-[13px] font-bold text-ink-3">
                {monthLabel(g.month, lang)}
              </h3>
              <ul className="mt-1 divide-y divide-line">
                {g.entries.map((e) => {
                  const scene = watchableScene(e, scenes);
                  const isNew = fresh.has(e.id);
                  return (
                    <li key={e.id} data-entry={e.id} data-new={isNew ? 'true' : undefined} className="flex items-start gap-3 py-3">
                      <span aria-hidden className="mt-[7px] size-2 shrink-0 rounded-full bg-accent" />
                      <p className="min-w-0 flex-1 text-[14.5px] leading-relaxed text-ink">
                        {isNew && (
                          <span data-testid="news-new" className="me-2 inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 align-[1px] text-[11.5px] font-bold text-accent-text">
                            <span aria-hidden className="size-1.5 rounded-full bg-accent" />
                            {t('howItWorks.newsNew')}
                          </span>
                        )}
                        {lang === 'ar' ? e.ar : e.en}
                      </p>
                      {scene !== null && (
                        <Link
                          to={`/how-it-works?scene=${scene}`}
                          aria-label={t('howItWorks.newsWatchAria', { title: t(`howItWorks.s${scene}Title`) })}
                          onClick={(ev) => {
                            if (onWatchScene) {
                              ev.preventDefault();
                              onWatchScene(scene);
                            }
                            onOpenChange(false);
                          }}
                          className="-my-1 inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-[13.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-surface-2"
                          data-testid="news-watch"
                        >
                          {t('howItWorks.newsWatch')}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
